import React, { useEffect, useState } from 'react'

const COUNTRIES = [
  ['France', 'Франция'],
  ['Switzerland', 'Швейцария'],
  ['Monaco', 'Монако'],
  ['Belgium', 'Бельгия'],
  ['Germany', 'Германия'],
  ['Italy', 'Италия'],
  ['Spain', 'Испания'],
  ['Portugal', 'Португалия'],
  ['United Kingdom', 'Великобритания'],
  ['United Arab Emirates', 'ОАЭ'],
  ['Hong Kong', 'Гонконг'],
  ['United States', 'США'],
]

const eur = (n) =>
  new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'EUR' }).format(n || 0)

// Профиль витрины хранится в браузере пользователя
const PROFILE_KEY = 'vitrine_profile_v1'
function loadProfile() {
  try {
    return JSON.parse(localStorage.getItem(PROFILE_KEY)) || null
  } catch {
    return null
  }
}
function saveProfile(p) {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(p))
  } catch {}
}

function Setup({ onDone, initial }) {
  const [name, setName] = useState(initial?.name || '')
  const [country, setCountry] = useState(initial?.country || 'France')
  const [city, setCity] = useState(initial?.city || '')

  return (
    <div className="setup">
      <div className="mark">V</div>
      <h1>Ваша витрина</h1>
      <p className="lead">Агент найдёт товар и покажет только то, что доставят вам.</p>

      <label>Название витрины</label>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Например, Maison Roman" />

      <label>Страна доставки</label>
      <select value={country} onChange={(e) => setCountry(e.target.value)}>
        {COUNTRIES.map(([v, l]) => (
          <option key={v} value={v}>{l}</option>
        ))}
      </select>

      <label>Город</label>
      <input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Бордо" />

      <button
        className="gold"
        disabled={!name.trim()}
        onClick={() => onDone({ name: name.trim(), country, city: city.trim() })}
      >
        Создать витрину
      </button>
    </div>
  )
}

function Card({ o, best, onBuy }) {
  const [imgOk, setImgOk] = useState(!!o.image)
  return (
    <div className={'card' + (best ? ' best' : '')}>
      <div className="thumb">
        {imgOk ? (
          <img src={o.image} alt="" onError={() => setImgOk(false)} referrerPolicy="no-referrer" />
        ) : (
          <span>{(o.title || '?').slice(0, 1)}</span>
        )}
      </div>
      <div className="info">
        {best && o.savingVsNext > 0 && (
          <div className="saving">Агент нашёл на {eur(o.savingVsNext)} дешевле</div>
        )}
        <div className="title">{o.title}</div>
        <div className="total">{eur(o.total)}</div>
        <div className="breakdown">
          {eur(o.price)} + доставка {eur(o.shipping)}
          {o.fee > 0 ? ` + сбор ${eur(o.fee)}` : ''}
        </div>
        <div className="row">
          <span className={'badge ' + o.type}>
            {o.type === 'included' ? 'Агент оплачен магазином' : `Сбор агента ${eur(o.fee)}`}
          </span>
          {o.deliveryDays && <span className="days">{o.deliveryDays}</span>}
        </div>
        <button className="gold small" onClick={() => onBuy(o)}>Купить</button>
      </div>
    </div>
  )
}

function Checkout({ o, onClose }) {
  return (
    <div className="sheet-bg" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <h2>Подтверждение</h2>
        <div className="title">{o.title}</div>
        <div className="line"><span>Товар</span><span>{eur(o.price)}</span></div>
        <div className="line"><span>Доставка</span><span>{eur(o.shipping)}</span></div>
        <div className="line"><span>Сбор агента</span><span>{o.fee > 0 ? eur(o.fee) : 'оплачен магазином'}</span></div>
        <div className="line sum"><span>Итого</span><span>{eur(o.total)}</span></div>
        {o.converted && <div className="note">Цена переведена в евро по примерному курсу.</div>}
        <div className="seller">
          Продавец: <b>{o.store}</b> ({o.domain}). Оплата и доставка - у продавца, платформа действует как ваш агент.
        </div>
        <div className="deal">Сделка {o.id.slice(0, 8)}</div>
        <a
          className="gold block"
          href={o.url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => console.log('[checkout] go to seller', { deal: o.id, domain: o.domain, total: o.total })}
        >
          Перейти к оплате у продавца
        </a>
        <button className="ghost" onClick={onClose}>Отмена</button>
      </div>
    </div>
  )
}

export default function App() {
  const [profile, setProfile] = useState(loadProfile)
  const [editing, setEditing] = useState(false)
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [offers, setOffers] = useState(null)
  const [buying, setBuying] = useState(null)

  useEffect(() => {
    if (profile) document.title = profile.name
  }, [profile])

  if (!profile || editing) {
    return (
      <Setup
        initial={profile}
        onDone={(p) => {
          saveProfile(p)
          setProfile(p)
          setEditing(false)
        }}
      />
    )
  }

  async function search(e) {
    e?.preventDefault()
    if (!query.trim() || loading) return
    setLoading(true)
    setError('')
    setOffers(null)
    console.log('[search] start', query, profile)
    try {
      const r = await fetch('/api/search', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: query.trim(), country: profile.country, city: profile.city }),
      })
      const data = await r.json()
      console.log('[search] response', r.status, data)
      if (!r.ok) throw new Error(data.error || 'Ошибка')
      setOffers(data.offers)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const countryLabel = COUNTRIES.find(([v]) => v === profile.country)?.[1] || profile.country

  return (
    <div className="app">
      <header>
        <div className="brand">{profile.name}</div>
        <button className="link" onClick={() => setEditing(true)}>
          {profile.city ? profile.city + ', ' : ''}{countryLabel}
        </button>
      </header>

      <form className="search" onSubmit={search}>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Что найти?"
          enterKeyHint="search"
        />
        <button className="gold" disabled={loading || !query.trim()}>Найти</button>
      </form>

      {loading && (
        <div className="status">
          <div className="pulse" />
          Агент ищет и проверяет доставку. Обычно 30-60 секунд.
        </div>
      )}
      {error && <div className="status err">{error}</div>}
      {offers && offers.length === 0 && (
        <div className="status">Не нашёл предложений с доставкой к вам. Попробуйте уточнить запрос.</div>
      )}

      <div className="list">
        {offers?.map((o, i) => (
          <Card key={o.id} o={o} best={i === 0} onBuy={setBuying} />
        ))}
      </div>

      {buying && <Checkout o={buying} onClose={() => setBuying(null)} />}
    </div>
  )
}
