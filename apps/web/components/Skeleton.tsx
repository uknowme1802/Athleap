/** Grey shapes that hold a page's layout while its data loads, so nothing jumps when the content arrives. */

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

export function Bar({ w, h = 14, mt = 0 }: { w?: number | string; h?: number; mt?: number }) {
  return <div className="skeleton" style={{ height: h, width: w ?? "100%", marginTop: mt }} />;
}

/** A product card: picture, brand, two lines of name, price. */
export function CardSkeleton() {
  return (
    <div className="skeleton-card">
      <div className="skeleton skeleton-img" />
      <div className="skeleton-card-text">
        <Bar w="40%" h={10} />
        <Bar mt={8} />
        <Bar w="55%" mt={8} />
        <Bar w="30%" h={16} mt={10} />
      </div>
    </div>
  );
}

export function ProductGridSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div className="skeleton-grid">
      {range(count).map((i) => <CardSkeleton key={i} />)}
    </div>
  );
}

function Shell({ children, label = "Loading" }: { children: React.ReactNode; label?: string }) {
  return (
    <div className="container section" aria-busy="true" aria-label={label} role="status">
      {children}
    </div>
  );
}

/** Shop and brand pages: title, filter column, product grid. */
export function ShopSkeleton() {
  return (
    <Shell label="Loading products">
      <Bar w={220} h={28} />
      <Bar w={120} h={12} mt={10} />
      <div className="skeleton-shop">
        <div className="skeleton-filters">
          {range(5).map((i) => (
            <div key={i}>
              <Bar w="45%" h={12} />
              <Bar mt={12} />
              <Bar w="80%" mt={8} />
              <Bar w="65%" mt={8} />
            </div>
          ))}
        </div>
        <ProductGridSkeleton count={8} />
      </div>
    </Shell>
  );
}

/** Product page: gallery on the left, details and buy box on the right. */
export function ProductSkeleton() {
  return (
    <Shell label="Loading product">
      <div className="skeleton-pdp">
        <div>
          <div className="skeleton" style={{ aspectRatio: "1", width: "100%" }} />
          <div className="skeleton-thumbs">
            {range(4).map((i) => <div key={i} className="skeleton" />)}
          </div>
        </div>
        <div>
          <Bar w="30%" h={12} />
          <Bar w="80%" h={30} mt={14} />
          <Bar w="35%" h={26} mt={18} />
          <Bar w="25%" h={12} mt={28} />
          <div className="skeleton-sizes">
            {range(6).map((i) => <div key={i} className="skeleton" />)}
          </div>
          <Bar h={52} mt={28} />
          <Bar w="70%" mt={22} />
          <Bar w="55%" mt={10} />
        </div>
      </div>
    </Shell>
  );
}

/** Cart, checkout and order pages: a list on the left, a summary box on the right. */
export function ListSkeleton({ rows = 3, summary = true }: { rows?: number; summary?: boolean }) {
  return (
    <Shell>
      <Bar w={200} h={28} />
      <div className={summary ? "skeleton-split" : undefined} style={{ marginTop: 20 }}>
        <div className="skeleton-rows">
          {range(rows).map((i) => (
            <div key={i} className="skeleton-row">
              <div className="skeleton skeleton-thumb" />
              <div style={{ flex: 1 }}>
                <Bar w="60%" />
                <Bar w="35%" mt={10} />
                <Bar w="20%" h={16} mt={10} />
              </div>
            </div>
          ))}
        </div>
        {summary && (
          <div className="skeleton-box">
            <Bar w="50%" h={18} />
            <Bar mt={16} />
            <Bar mt={10} />
            <Bar mt={10} />
            <Bar h={48} mt={22} />
          </div>
        )}
      </div>
    </Shell>
  );
}

/** A single panel of text lines: account, order detail, admin detail pages. */
export function PanelSkeleton({ lines = 5 }: { lines?: number }) {
  return (
    <div className="skeleton-box" aria-busy="true" role="status" aria-label="Loading">
      <Bar w="40%" h={20} />
      {range(lines).map((i) => <Bar key={i} w={`${92 - ((i * 13) % 40)}%`} mt={14} />)}
    </div>
  );
}

/** Table rows for the admin lists. */
export function SkeletonRows({ cols, rows = 5 }: { cols: number; rows?: number }) {
  return (
    <>
      {range(rows).map((r) => (
        <tr key={r} aria-hidden="true">
          {range(cols).map((c) => (
            <td key={c}><Bar w={c === 0 ? "70%" : `${45 + ((r + c) * 11) % 40}%`} /></td>
          ))}
        </tr>
      ))}
    </>
  );
}

/** Page-width fallback for client pages waiting for sign-in state or data. */
export function PageSkeleton() {
  return <ListSkeleton rows={2} />;
}
