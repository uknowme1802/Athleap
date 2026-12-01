/** The Athleap runner, a solid black silhouette. Inherits colour from the text around it. */
export default function LogoMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" focusable="false">
      <g transform="translate(0 3.5)" dangerouslySetInnerHTML={{ __html: '<circle cx="45.00" cy="11.50" r="5.20"/><circle cx="41.00" cy="21.00" r="4.60"/><circle cx="29.00" cy="34.50" r="4.80"/><circle cx="51.00" cy="21.50" r="2.90"/><circle cx="57.00" cy="14.50" r="2.30"/><circle cx="33.00" cy="17.00" r="2.90"/><circle cx="24.00" cy="21.00" r="2.30"/><circle cx="44.00" cy="38.50" r="3.90"/><circle cx="52.00" cy="48.00" r="2.80"/><circle cx="58.00" cy="49.50" r="2.20"/><circle cx="21.00" cy="41.50" r="3.90"/><circle cx="11.00" cy="36.50" r="2.80"/><circle cx="5.50" cy="40.00" r="2.20"/><path d="M37.56 17.94L25.41 31.31L32.59 37.69L44.44 24.06Z"/><path d="M40.77 25.59L50.86 24.40L51.14 18.60L41.23 16.41Z"/><path d="M53.20 23.39L58.75 16.00L55.25 13.00L48.80 19.61Z"/><path d="M43.06 16.89L34.30 14.41L31.70 19.59L38.94 25.11Z"/><path d="M31.82 14.35L23.07 18.90L24.93 23.10L34.18 19.65Z"/><path d="M27.76 39.14L43.00 42.27L45.00 34.73L30.24 29.86Z"/><path d="M41.02 41.01L49.86 49.80L54.14 46.20L46.98 35.99Z"/><path d="M51.32 50.72L57.47 51.63L58.53 47.37L52.68 45.28Z"/><path d="M25.84 30.89L18.43 38.56L23.57 44.44L32.16 38.11Z"/><path d="M22.74 38.01L12.25 34.00L9.75 39.00L19.26 44.99Z"/><path d="M9.50 34.14L4.32 38.14L6.68 41.86L12.50 38.86Z"/>' }} />
    </svg>
  );
}
