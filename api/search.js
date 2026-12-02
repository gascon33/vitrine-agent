// Агент-закупщик: ищет товар с подтверждённой доставкой в страну пользователя,
// считает итоговую цену и тип комиссии, сортирует по итоговой цене.

import { randomUUID } from 'node:crypto'

const MODEL = process.env.AGENT_MODEL || 'claude-sonnet-5-5'

// Правило сбора для товаров «комиссия плюс»
const FEE_RATE = 0.03
const FEE_MIN = 0.5
const FEE_CAP = 9.9

// Магазины с партнёрской комиссией: домены через запятую в переменной PARTNER_DOMAINS
const PARTNERS = (process.env.PARTNER_DOMAINS || '')
  .split(',')
  .map((d) => d.trim().toLowerCase())
  .filter(Boolean)

const round2 = (n) => Math.round(n * 100) / 100

function domainOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase()
  } catch {
    return ''
  }
}

function isPartner(url) {
  const d = domainOf(url)
  return PARTNERS.some((p) => d === p || d.endsWith('.' + p))
}

function buildPrompt({ query, country, city }) {
  return `Ты - агент-закупщик. Пользователь ищет: "${query}".
Адрес доставки: ${city ? city + ', ' : ''}${country}.

Задача:
1. Найди в интернете реальные предложения этого товара в разных магазинах: и местные (рядом с пользователем), и зарубежные.
2. Оставь ТОЛЬКО предложения, где магазин явно доставляет в страну "${country}". Если доставка туда не подтверждена - не включай.
3. Для каждого предложения укажи цену товара и стоимость доставки в евро. Если цена в другой валюте - переведи по текущему курсу примерно и отметь converted: true.
4. Ссылка url должна вести прямо на страницу товара в магазине.
5. image - прямая ссылка на фото товара, если нашёл, иначе пустая строка.
6. От 3 до 8 предложений. Не выдумывай: только то, что нашёл.

Ответь ТОЛЬКО JSON внутри тегов <json></json>, без другого текста:
<json>
{"offers":[{"title":"","store":"","url":"","image":"","price_eur":0,"shipping_eur":0,"converted":false,"delivery_days":"","delivery_confirmed":true,"notes":""}]}
</json>`
}

async function callAgent(prompt) {
  const messages = [{ role: 'user', content: prompt }]
  let collected = ''

  // pause_turn: серверный поиск может прерваться, тогда продолжаем
  for (let i = 0; i < 4; i++) {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 4000,
        tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 6 }],
        messages,
      }),
    })

    if (!r.ok) {
      const t = await r.text()
      console.log('[agent] API error', r.status, t)
      throw new Error('Agent API ' + r.status)
    }

    const data = await r.json()
    console.log('[agent] stop_reason', data.stop_reason, 'usage', JSON.stringify(data.usage))

    for (const block of data.content || []) {
      if (block.type === 'text') collected += block.text
    }

    if (data.stop_reason === 'pause_turn') {
      messages.push({ role: 'assistant', content: data.content })
      continue
    }
    break
  }

  return collected
}

function parseOffers(text) {
  const m = text.match(/<json>([\s\S]*?)<\/json>/)
  const raw = m ? m[1] : text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed.offers) ? parsed.offers : []
  } catch (e) {
    console.log('[agent] JSON parse failed', e.message, raw.slice(0, 500))
    return []
  }
}

export function priceOffers(offers) {
  const valid = offers
    .filter((o) => o && o.url && o.delivery_confirmed !== false)
    .map((o) => {
      const price = Number(o.price_eur) || 0
      const shipping = Number(o.shipping_eur) || 0
      const partner = isPartner(o.url)
      return {
        id: randomUUID(), // ID сделки - для учёта комиссии
        title: String(o.title || '').trim(),
        store: String(o.store || domainOf(o.url)),
        domain: domainOf(o.url),
        url: o.url,
        image: o.image || '',
        price: round2(price),
        shipping: round2(shipping),
        converted: !!o.converted,
        deliveryDays: String(o.delivery_days || ''),
        notes: String(o.notes || ''),
        type: partner ? 'included' : 'plus',
      }
    })
    .filter((o) => o.price > 0)

  // Сбор: 3%, мин 0,50, потолок 9,90, и не больше найденной экономии
  for (const o of valid) {
    if (o.type === 'included') {
      o.fee = 0
      continue
    }
    const base = o.price + o.shipping
    const standard = Math.min(FEE_CAP, Math.max(FEE_MIN, base * FEE_RATE))
    const others = valid.filter((x) => x !== o).map((x) => x.price + x.shipping)
    const nextBest = others.length ? Math.min(...others) : null
    const saving = nextBest !== null ? nextBest - base : null
    o.fee = round2(saving !== null && saving > 0 ? Math.max(FEE_MIN, Math.min(standard, saving)) : standard)
  }

  for (const o of valid) o.total = round2(o.price + o.shipping + o.fee)
  valid.sort((a, b) => a.total - b.total)

  // Экономия лучшего варианта относительно следующего
  if (valid.length > 1) valid[0].savingVsNext = round2(valid[1].total - valid[0].total)

  return valid
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  if (!process.env.ANTHROPIC_API_KEY) return res.status(500).json({ error: 'ANTHROPIC_API_KEY не задан' })

  const { query, country, city } = req.body || {}
  if (!query || !country) return res.status(400).json({ error: 'Нужны query и country' })

  console.log('[search]', { query, country, city })
  const started = Date.now()

  try {
    const text = await callAgent(buildPrompt({ query, country, city }))
    const offers = priceOffers(parseOffers(text))
    console.log('[search] offers', offers.length, 'ms', Date.now() - started)
    return res.status(200).json({ offers })
  } catch (e) {
    console.log('[search] failed', e.message)
    return res.status(502).json({ error: 'Агент не ответил. Попробуйте ещё раз.' })
  }
}
