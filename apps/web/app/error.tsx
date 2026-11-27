"use client";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="container section empty">
      <h1>Something went wrong</h1>
      <p className="muted">We could not load this page. Please try again in a moment.</p>
      <button className="btn btn-primary" onClick={reset}>Try again</button>
    </div>
  );
}
