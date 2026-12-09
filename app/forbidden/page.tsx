import Link from "next/link";
export default function Forbidden() {
  return (
    <main className="flex min-h-screen items-center justify-center p-6 text-center">
      <div>
        <div className="serif text-3xl">Sin acceso</div>
        <p className="mt-2 text-muted">Tu rol no puede abrir esta sección.</p>
        <Link href="/" className="btn mt-4">Volver</Link>
      </div>
    </main>
  );
}
