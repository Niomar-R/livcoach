import Link from 'next/link';

export default function NotFound() {
  return (
    <div>
      <h1>Niet gevonden (404)</h1>
      <p>Deze pagina of dit onderdeel bestaat niet binnen uw onderneming.</p>
      <Link href="/">Naar het dashboard</Link>
    </div>
  );
}
