import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { LabApiError, idempotencyKey, labApi } from './shared/api/client'
import type { LabOrder, LabUser, Product } from './shared/api/contracts'
import { applyColorScheme } from './shared/theme/theme'
import type { ColorScheme } from './shared/theme/theme'
import styles from './features/shop/Shop.module.css'

type View = 'catalog' | 'cart' | 'orders'

const navItems: { id: View; label: string; icon: string }[] = [
  { id: 'catalog', label: 'Catálogo', icon: '▦' },
  { id: 'cart', label: 'Pedido', icon: '＋' },
  { id: 'orders', label: 'Historial', icon: '↺' },
]

function formatMoney(value: string): string {
  return new Intl.NumberFormat('es-EC', { style: 'currency', currency: 'USD' }).format(Number(value))
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('es-EC', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

function safeMessage(error: unknown): string {
  return error instanceof LabApiError ? error.message : 'No se pudo completar la operación.'
}

function App() {
  const [token, setToken] = useState<string | null>(null)
  const [tokenExpiresAt, setTokenExpiresAt] = useState<number | null>(null)
  const [user, setUser] = useState<LabUser | null>(null)
  const [view, setView] = useState<View>('catalog')
  const [scheme, setScheme] = useState<ColorScheme>(
    document.documentElement.dataset.colorScheme === 'dark' ? 'dark' : 'light',
  )
  const [products, setProducts] = useState<Product[]>([])
  const [cart, setCart] = useState<Record<string, number>>({})
  const [orders, setOrders] = useState<LabOrder[]>([])
  const [selectedOrder, setSelectedOrder] = useState<LabOrder | null>(null)
  const [loading, setLoading] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [pendingKey, setPendingKey] = useState(idempotencyKey)

  const cartCount = Object.values(cart).reduce((sum, quantity) => sum + quantity, 0)
  const cartTotal = useMemo(() => products.reduce((sum, product) => {
    return sum + Number(product.unitPrice) * (cart[product.id] ?? 0)
  }, 0), [cart, products])

  useEffect(() => {
    if (!token) return
    let active = true
    setLoading(true)
    setActionError(null)
    labApi.listProducts(token)
      .then((page) => { if (active) setProducts(page.items) })
      .catch((error: unknown) => {
        if (active) expireIfUnauthorized(error, clearSession, setActionError)
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [token])

  useEffect(() => {
    if (!token || tokenExpiresAt === null) return
    const remaining = Math.max(0, tokenExpiresAt - Date.now())
    const timer = window.setTimeout(() => {
      clearSession()
      setNotice('Tu sesión venció. Inicia sesión nuevamente.')
    }, remaining)
    return () => window.clearTimeout(timer)
  }, [token, tokenExpiresAt])

  useEffect(() => {
    if (!token || view !== 'orders') return
    let active = true
    setLoading(true)
    setActionError(null)
    labApi.listOrders(token)
      .then((page) => { if (active) setOrders(page.items) })
      .catch((error: unknown) => {
        if (active) expireIfUnauthorized(error, clearSession, setActionError)
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [token, view])

  function expireIfUnauthorized(error: unknown, expire: () => void, setError: (message: string) => void) {
    if (error instanceof LabApiError && error.status === 401) expire()
    setError(safeMessage(error))
  }

  function clearSession() {
    setToken(null)
    setTokenExpiresAt(null)
    setUser(null)
    setProducts([])
    setOrders([])
    setCart({})
    setSelectedOrder(null)
    setView('catalog')
  }

  function toggleTheme() {
    const next = scheme === 'light' ? 'dark' : 'light'
    setScheme(next)
    applyColorScheme(next)
    window.localStorage.setItem('lab-color-scheme', next)
  }

  async function onLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    setLoading(true)
    setActionError(null)
    try {
      const session = await labApi.login(String(values.get('username')), String(values.get('password')))
      // Access JWT stays in React memory and disappears when the page is closed or refreshed.
      setToken(session.accessToken)
      setTokenExpiresAt(Date.now() + session.expiresInSeconds * 1000)
      setUser(session.user)
      setNotice('Sesión iniciada. Tu acceso vence en 15 minutos.')
    } catch (error) {
      setActionError(safeMessage(error))
    } finally {
      setLoading(false)
    }
  }

  function updateQuantity(productId: string, change: number) {
    setCart((current) => {
      const quantity = Math.max(0, Math.min(100, (current[productId] ?? 0) + change))
      const next = { ...current }
      if (quantity === 0) delete next[productId]
      else next[productId] = quantity
      return next
    })
    setPendingKey(idempotencyKey())
    setNotice(null)
  }

  async function submitOrder() {
    if (!token || Object.keys(cart).length === 0) return
    setLoading(true)
    setActionError(null)
    setNotice(null)
    try {
      const order = await labApi.createOrder(token,
        Object.entries(cart).map(([productId, quantity]) => ({ productId, quantity })), pendingKey)
      setCart({})
      setPendingKey(idempotencyKey())
      setSelectedOrder(order)
      setNotice('Pedido registrado correctamente.')
      setView('orders')
      setOrders((current) => [order, ...current.filter((item) => item.id !== order.id)])
    } catch (error) {
      expireIfUnauthorized(error, clearSession, setActionError)
      // Keep the same idempotency key and cart so a retry cannot duplicate an order.
    } finally {
      setLoading(false)
    }
  }

  async function openOrder(orderId: string) {
    if (!token) return
    setLoading(true)
    setActionError(null)
    try {
      setSelectedOrder(await labApi.getOrder(token, orderId))
    } catch (error) {
      expireIfUnauthorized(error, clearSession, setActionError)
    } finally {
      setLoading(false)
    }
  }

  function logout() {
    clearSession()
    setActionError(null)
    setNotice('Sesión cerrada.')
  }

  if (!token) {
    return <main className={styles.loginPage}>
      <section className={styles.loginCard} aria-labelledby="login-heading">
        <div className={styles.brandMark} aria-hidden="true">L</div>
        <p className={styles.eyebrow}>LABORATORIO DISTRIBUIDO</p>
        <h1 id="login-heading">Tus pedidos,<br />en un solo lugar.</h1>
        <p className={styles.muted}>Ingresa con tu cuenta del laboratorio para consultar el catálogo y tus pedidos.</p>
        <form className={styles.loginForm} onSubmit={onLogin}>
          <label htmlFor="username">Usuario</label>
          <input id="username" name="username" autoComplete="username" minLength={3} maxLength={64} required />
          <label htmlFor="password">Contraseña</label>
          <input id="password" name="password" type="password" autoComplete="current-password" maxLength={72} required />
          {actionError && <p className={styles.error} role="alert">{actionError}</p>}
          <button className={styles.primaryButton} type="submit" disabled={loading}>
            {loading ? 'Ingresando…' : 'Entrar'} <span aria-hidden="true">→</span>
          </button>
        </form>
        <p className={styles.securityNote}>La sesión se guarda solo en memoria y vence en 15 minutos.</p>
      </section>
      <button className={styles.themeButton} onClick={toggleTheme} aria-label={`Cambiar a tema ${scheme === 'light' ? 'oscuro' : 'claro'}`}>
        {scheme === 'light' ? '☾' : '☀'} <span>{scheme === 'light' ? 'Tema oscuro' : 'Tema claro'}</span>
      </button>
    </main>
  }

  return <div className={styles.appShell}>
    <header className={styles.topBar}>
      <a className={styles.brand} href="#catalog" onClick={() => setView('catalog')} aria-label="Inicio del laboratorio">
        <span className={styles.brandMarkSmall} aria-hidden="true">L</span><span>Laboratorio</span>
      </a>
      <div className={styles.accountActions}>
        <button className={styles.themeButtonCompact} onClick={toggleTheme} aria-label={`Cambiar a tema ${scheme === 'light' ? 'oscuro' : 'claro'}`}>
          {scheme === 'light' ? '☾' : '☀'}
        </button>
        <span className={styles.userBadge}><span className={styles.avatar} aria-hidden="true">{user?.username.slice(0, 1).toUpperCase()}</span><span>{user?.username}</span></span>
        <button className={styles.textButton} onClick={logout}>Salir</button>
      </div>
    </header>

    <main className={styles.content}>
      <section className={styles.pageHeading}>
        <div>
          <p className={styles.eyebrow}>ESPACIO DE COMPRAS</p>
          <h1>{view === 'catalog' ? 'Explora el catálogo' : view === 'cart' ? 'Tu pedido' : 'Tus pedidos'}</h1>
          <p className={styles.muted}>{view === 'catalog' ? 'Productos de prueba disponibles en el laboratorio.' : view === 'cart' ? 'Revisa los artículos antes de confirmar.' : 'Consulta el detalle de tus compras anteriores.'}</p>
        </div>
        <div className={styles.rolePill}>{user?.role === 'ADMIN' ? 'Administrador' : 'Usuario'}</div>
      </section>

      {notice && <p className={styles.notice} role="status">{notice}</p>}
      {actionError && <p className={styles.errorBanner} role="alert">{actionError}</p>}
      {loading && <p className={styles.loading} role="status">Cargando…</p>}

      {view === 'catalog' && <section aria-label="Catálogo de productos" className={styles.productGrid}>
        {!loading && products.length === 0 && <div className={styles.emptyState}><span className={styles.emptyIcon} aria-hidden="true">▦</span><h2>El catálogo está vacío</h2><p>Cuando haya productos disponibles, aparecerán aquí.</p></div>}
        {products.map((product) => <article className={styles.productCard} key={product.id}>
          <div className={styles.productArtwork} aria-hidden="true"><span>{product.name.trim().slice(0, 1).toUpperCase()}</span><span className={styles.testStamp}>LAB</span></div>
          <div className={styles.productInfo}>
            <div className={styles.productMeta}><span>{product.sku}</span>{product.testData && <span className={styles.testBadge}>Dato de prueba</span>}</div>
            <h2>{product.name}</h2>
            <p className={styles.description}>{product.description}</p>
            <div className={styles.productFooter}>
              <strong>{formatMoney(product.unitPrice)}</strong>
              <button className={styles.addButton} disabled={loading} onClick={() => updateQuantity(product.id, 1)} aria-label={`Agregar ${product.name} al pedido`}>
                <span aria-hidden="true">＋</span> Agregar
              </button>
            </div>
          </div>
        </article>)}
      </section>}

      {view === 'cart' && <section className={styles.panel} aria-label="Resumen del pedido">
        {Object.keys(cart).length === 0 ? <div className={styles.emptyState}><span className={styles.emptyIcon} aria-hidden="true">＋</span><h2>Aún no tienes productos</h2><p>Vuelve al catálogo para agregar lo que necesitas.</p><button className={styles.secondaryButton} onClick={() => setView('catalog')}>Ver catálogo <span aria-hidden="true">→</span></button></div> : <>
          <div className={styles.cartList}>
            {Object.entries(cart).map(([productId, quantity]) => {
              const product = products.find((item) => item.id === productId)
              if (!product) return null
              return <article className={styles.cartRow} key={productId}>
                <div className={styles.cartProductMark} aria-hidden="true">{product.name.slice(0, 1).toUpperCase()}</div>
                <div className={styles.cartProductName}><h2>{product.name}</h2><span>{formatMoney(product.unitPrice)} · {product.sku}</span></div>
                <div className={styles.quantityControl} aria-label={`Cantidad de ${product.name}`}>
                  <button disabled={loading} onClick={() => updateQuantity(productId, -1)} aria-label={`Reducir cantidad de ${product.name}`}>−</button><output>{quantity}</output>
                  <button disabled={loading} onClick={() => updateQuantity(productId, 1)} aria-label={`Aumentar cantidad de ${product.name}`}>＋</button>
                </div>
                <strong className={styles.lineTotal}>{formatMoney(String(Number(product.unitPrice) * quantity))}</strong>
              </article>
            })}
          </div>
          <div className={styles.orderSummary}><span>Total del pedido</span><strong>{formatMoney(String(cartTotal))}</strong></div>
          <div className={styles.confirmRow}><p>El pedido se valida con el servicio de productos antes de guardarse.</p><button className={styles.primaryButton} onClick={submitOrder} disabled={loading}>{loading ? 'Procesando…' : 'Confirmar pedido'} <span aria-hidden="true">→</span></button></div>
        </>}
      </section>}

      {view === 'orders' && <div className={styles.orderLayout}>
        <section className={styles.orderList} aria-label="Historial de pedidos">
          {orders.length === 0 && !loading ? <div className={styles.emptyState}><span className={styles.emptyIcon} aria-hidden="true">↺</span><h2>Tu historial está vacío</h2><p>Cuando confirmes un pedido, aparecerá aquí.</p></div> : orders.map((order) => <button className={`${styles.orderCard} ${selectedOrder?.id === order.id ? styles.orderSelected : ''}`} key={order.id} onClick={() => openOrder(order.id)}>
            <span className={styles.orderIcon} aria-hidden="true">↗</span><span className={styles.orderCardText}><strong>Pedido #{order.id.slice(0, 8)}</strong><small>{formatDate(order.createdAt)} · {order.items.length} {order.items.length === 1 ? 'artículo' : 'artículos'}</small></span><strong>{formatMoney(order.totalAmount)}</strong>
          </button>)}
        </section>
        {selectedOrder && <article className={styles.orderDetail}>
          <div className={styles.detailHeader}><div><p className={styles.eyebrow}>DETALLE</p><h2>Pedido #{selectedOrder.id.slice(0, 8)}</h2></div><span className={styles.statusPill}>Creado</span></div>
          <p className={styles.detailDate}>{formatDate(selectedOrder.createdAt)}</p>
          <div className={styles.detailItems}>{selectedOrder.items.map((item) => <div className={styles.detailRow} key={item.productId}><div><strong>{item.name}</strong><small>{item.quantity} × {formatMoney(item.unitPrice)}</small></div><strong>{formatMoney(item.lineTotal)}</strong></div>)}</div>
          <div className={styles.orderSummary}><span>Total</span><strong>{formatMoney(selectedOrder.totalAmount)}</strong></div>
        </article>}
      </div>}
    </main>

    <nav className={styles.bottomNav} aria-label="Navegación principal">
      {navItems.map((item) => <button key={item.id} className={view === item.id ? styles.navActive : ''} onClick={() => setView(item.id)} aria-current={view === item.id ? 'page' : undefined}>
        <span className={styles.navIcon} aria-hidden="true">{item.icon}</span><span>{item.label}</span>{item.id === 'cart' && cartCount > 0 && <span className={styles.cartCount}>{cartCount}</span>}
      </button>)}
    </nav>
  </div>
}

export default App
