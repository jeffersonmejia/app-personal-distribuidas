import styles from './features/shell/App.module.css'

function App() {
  return (
    <main className={styles.shell}>
      <header className={styles.header}>
        <p className={styles.eyebrow}>Plataforma de operaciones</p>
        <h1>AIOps</h1>
      </header>
      <section className={styles.intro} aria-labelledby="welcome-title">
        <h2 id="welcome-title">Diagnóstico y recuperación controlada</h2>
        <p>
          La base del sistema está lista. Los paneles y las operaciones se
          incorporarán junto con sus contratos y servicios reales.
        </p>
      </section>
    </main>
  )
}

export default App
