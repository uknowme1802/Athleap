import Link from "next/link";
export default function NotFound() {
  return (
    <div className="container section empty">
      <h1>Page not found</h1>
      <Link href="/" className="btn btn-primary">Back home</Link>
    </div>
  );
}
