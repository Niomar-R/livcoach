'use client';

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main id="main" className="center-page">
      <h1>Tijdelijk niet beschikbaar</h1>
      <p>Er ging iets mis bij het laden. Probeer het over enkele ogenblikken opnieuw.</p>
      <button type="button" className="button" onClick={reset}>
        Opnieuw proberen
      </button>
    </main>
  );
}
