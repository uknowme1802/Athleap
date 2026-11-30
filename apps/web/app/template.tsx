/** Unlike a layout, a template is created again on every page change, so each page fades in softly. */
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="page-enter">{children}</div>;
}
