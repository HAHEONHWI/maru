export function App() {
  const { versions } = window.maru
  return (
    <div className="shell">
      <aside className="sidebar" aria-label="Sidebar">
        <span className="brand">Maru</span>
      </aside>
      <main className="main">
        <h1>Maru</h1>
        <p>Workspace coming soon.</p>
        <p className="meta">
          Electron {versions.electron} · Chrome {versions.chrome} · Node {versions.node}
        </p>
      </main>
    </div>
  )
}
