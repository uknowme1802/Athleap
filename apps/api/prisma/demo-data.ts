// Placeholder catalog data. Brands, sellers and products here are fictional
// stand-ins. Replace with a database / API (see README) before launch.

export type Gender = "men" | "women" | "kids" | "unisex";
export type CategoryId =
  | "shoes"
  | "jackets"
  | "tshirts"
  | "hoodies"
  | "pants"
  | "shorts"
  | "tracksuits";

export interface Brand {
  id: string;
  name: string;
  tagline: string;
  color: string;
}

export interface Seller {
  id: string;
  name: string;
  location: string;
  rating: number;
  ratingCount: number;
  joined: string;
  firstParty?: boolean;
}

export interface Offer {
  sellerId: string;
  price: number; // AED
  wasPrice?: number; // AED, shown struck through when on sale
  stock: Record<string, number>; // size -> qty
  express: boolean; // next-day delivery in UAE
}

export interface Product {
  id: string;
  slug: string;
  name: string;
  brandId: string;
  category: CategoryId;
  gender: Gender;
  colorName: string;
  colors: [string, string];
  sizes: string[];
  offers: Offer[];
  rating: number;
  reviews: number;
  description: string;
  features: string[];
  isNew: boolean;
  bestseller: boolean;
}

export const CURRENCY = "AED";

export const categories: { id: CategoryId; name: string; blurb: string }[] = [
  { id: "shoes", name: "Shoes", blurb: "Runners, sneakers and trainers" },
  { id: "jackets", name: "Jackets", blurb: "Windbreakers, puffers and shells" },
  { id: "tshirts", name: "T-shirts", blurb: "Tees and training tops" },
  { id: "hoodies", name: "Hoodies", blurb: "Hoodies and sweatshirts" },
  { id: "pants", name: "Pants", blurb: "Joggers and track pants" },
  { id: "shorts", name: "Shorts", blurb: "Running and training shorts" },
  { id: "tracksuits", name: "Tracksuits", blurb: "Matching sets" },
];

export const genders: { id: Gender; name: string }[] = [
  { id: "men", name: "Men" },
  { id: "women", name: "Women" },
  { id: "kids", name: "Kids" },
  { id: "unisex", name: "Unisex" },
];

export const brands: Brand[] = [
  { id: "velox", name: "Velox", tagline: "Built for speed", color: "#111111" },
  { id: "northpeak", name: "Northpeak", tagline: "Outdoor performance", color: "#2b2926" },
  { id: "kinetica", name: "Kinetica", tagline: "Move different", color: "#4a453c" },
  { id: "arda", name: "Arda", tagline: "Street heritage", color: "#6b6350" },
  { id: "tempo", name: "Tempo", tagline: "Run your rhythm", color: "#8a7f66" },
  { id: "ridgeline", name: "Ridgeline", tagline: "Trail ready", color: "#3a362f" },
  { id: "halo", name: "Halo Sport", tagline: "Everyday athletic", color: "#a39a82" },
  { id: "sable", name: "Sable & Co", tagline: "Premium essentials", color: "#1f1d1a" },
];

export const sellers: Seller[] = [
  { id: "athleap", name: "Athleap", location: "Dubai", rating: 4.8, ratingCount: 12840, joined: "2026", firstParty: true },
  { id: "marina-sports", name: "Marina Sports Hub", location: "Dubai Marina", rating: 4.6, ratingCount: 3120, joined: "2026" },
  { id: "deira-kicks", name: "Deira Kicks", location: "Deira, Dubai", rating: 4.4, ratingCount: 1985, joined: "2026" },
  { id: "alquoz-outfitters", name: "Al Quoz Outfitters", location: "Al Quoz, Dubai", rating: 4.7, ratingCount: 864, joined: "2026" },
  { id: "gulf-active", name: "Gulf Active Wear", location: "Sharjah", rating: 4.3, ratingCount: 2210, joined: "2026" },
];

export const emirates = [
  "Dubai",
  "Abu Dhabi",
  "Sharjah",
  "Ajman",
  "Umm Al Quwain",
  "Ras Al Khaimah",
  "Fujairah",
];

// ---------- deterministic generator ----------

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const palette: { name: string; colors: [string, string] }[] = [
  { name: "Black / White", colors: ["#1d1d24", "#f4f4f4"] },
  { name: "Cloud White", colors: ["#f1f1ee", "#c9c9c4"] },
  { name: "Ocean Blue", colors: ["#2b5fd9", "#bcd2ff"] },
  { name: "Ember Red", colors: ["#d83a2c", "#ffd0c9"] },
  { name: "Forest Green", colors: ["#2f6b4f", "#c8e6d4"] },
  { name: "Sand", colors: ["#cdb38b", "#6b5638"] },
  { name: "Volt", colors: ["#c6e83a", "#283010"] },
  { name: "Grape", colors: ["#6a3fc1", "#e1d4ff"] },
  { name: "Slate Grey", colors: ["#5d6470", "#dfe3e8"] },
  { name: "Sunset Orange", colors: ["#f07a24", "#2a1a0e"] },
];

const models: Record<CategoryId, { names: string[]; noun: string; price: [number, number] }> = {
  shoes: { names: ["Aero Run", "Glide", "Court Classic", "Pulse", "Stride Pro", "Terra Trail", "Volt Knit", "Retro 88"], noun: "Shoes", price: [229, 749] },
  jackets: { names: ["Storm Shell", "Puffer Lite", "Track Jacket", "Windrunner", "Thermal Zip"], noun: "Jacket", price: [249, 899] },
  tshirts: { names: ["Core Tee", "Dri Training Tee", "Logo Tee", "Graphic Tee", "Seamless Top"], noun: "T-shirt", price: [69, 189] },
  hoodies: { names: ["Fleece Hoodie", "Club Pullover", "Tech Hoodie", "Crew Sweatshirt"], noun: "Hoodie", price: [179, 429] },
  pants: { names: ["Tapered Jogger", "Track Pant", "Tech Fleece Jogger", "Woven Pant"], noun: "Pants", price: [149, 379] },
  shorts: { names: ["Run Short 5in", "Training Short", "Mesh Short", "Cargo Short"], noun: "Shorts", price: [79, 199] },
  tracksuits: { names: ["Classic Tracksuit", "Poly Set", "Fleece Set"], noun: "Tracksuit", price: [299, 649] },
};

const sizeSets: Record<string, string[]> = {
  shoesMen: ["39", "40", "41", "42", "43", "44", "45", "46"],
  shoesWomen: ["36", "37", "38", "39", "40", "41", "42"],
  shoesKids: ["28", "29", "30", "31", "32", "33", "34", "35"],
  shoesUnisex: ["37", "38", "39", "40", "41", "42", "43", "44", "45"],
  apparel: ["XS", "S", "M", "L", "XL", "XXL"],
  kids: ["4-5Y", "6-7Y", "8-9Y", "10-11Y", "12-13Y"],
};

function sizesFor(category: CategoryId, gender: Gender) {
  if (category === "shoes") {
    if (gender === "men") return sizeSets.shoesMen;
    if (gender === "women") return sizeSets.shoesWomen;
    if (gender === "kids") return sizeSets.shoesKids;
    return sizeSets.shoesUnisex;
  }
  return gender === "kids" ? sizeSets.kids : sizeSets.apparel;
}

const descriptions: Record<CategoryId, string> = {
  shoes: "A responsive everyday shoe with a cushioned midsole, breathable upper and grippy rubber outsole. Comfortable from the morning commute to the evening run.",
  jackets: "A lightweight layer that blocks wind and light rain, with a packable design and zip pockets to keep essentials secure.",
  tshirts: "A soft, quick-drying tee cut for movement. Made to handle the Gulf heat during training and everyday wear.",
  hoodies: "A brushed-fleece hoodie with a roomy hood, kangaroo pocket and ribbed cuffs. Warm without the bulk.",
  pants: "Tapered joggers with an elastic waistband, adjustable drawcord and zip pockets for a clean, modern fit.",
  shorts: "Lightweight shorts with a built-in liner, side splits for range of motion and a secure key pocket.",
  tracksuits: "A matching jacket and pant set in smooth tricot fabric, with a full-zip top and cuffed legs.",
};

const featureSets: Record<CategoryId, string[]> = {
  shoes: ["Cushioned foam midsole", "Breathable engineered mesh", "Durable rubber outsole", "Padded collar and tongue"],
  jackets: ["Water-repellent finish", "Packs into its own pocket", "Zip hand pockets", "Adjustable hood"],
  tshirts: ["Moisture-wicking fabric", "Flatlock seams", "Regular fit", "Machine washable"],
  hoodies: ["Brushed-back fleece", "Kangaroo pocket", "Ribbed cuffs and hem", "Relaxed fit"],
  pants: ["Elastic waist with drawcord", "Zip side pockets", "Tapered leg", "Cuffed ankles"],
  shorts: ["Built-in brief liner", "Quick-dry fabric", "Reflective details", "Secure key pocket"],
  tracksuits: ["Full-zip jacket", "Matching pants", "Smooth tricot fabric", "Ribbed cuffs"],
};

function slugify(s: string) {
  return s.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

function roundPrice(n: number) {
  return Math.round(n / 10) * 10 - 1; // e.g. 349
}

function generate(): Product[] {
  const r = rng(20261120);
  const out: Product[] = [];
  const genderOrder: Gender[] = ["men", "women", "kids", "unisex"];
  let id = 1;
  for (const brand of brands) {
    for (const cat of categories) {
      const m = models[cat.id];
      // 1-2 products per brand per category
      const count = r() > 0.45 ? 2 : 1;
      for (let i = 0; i < count; i++) {
        const modelName = m.names[Math.floor(r() * m.names.length)];
        const version = r() > 0.6 ? ` ${Math.floor(r() * 4) + 2}` : "";
        const gender = genderOrder[Math.floor(r() * (cat.id === "tracksuits" ? 3 : 4))];
        const col = palette[Math.floor(r() * palette.length)];
        const genderLabel = gender === "unisex" ? "" : `${gender === "men" ? "Men's" : gender === "women" ? "Women's" : "Kids'"} `;
        const hasNoun = /(Jacket|Shell|Puffer|Lite|Windrunner|Zip|Tee|Top|Hoodie|Pullover|Sweatshirt|Jogger|Pant|Short.*|Tracksuit|Set)$/.test(modelName);
        const name = `${brand.name} ${genderLabel}${modelName}${version}${hasNoun ? "" : " " + m.noun}`;
        const sizes = sizesFor(cat.id, gender);
        const base = roundPrice(m.price[0] + r() * (m.price[1] - m.price[0]));

        // Offers: Athleap first-party sometimes, plus 1-2 marketplace sellers.
        const sellerPool = sellers.filter((s) => !s.firstParty);
        const offers: Offer[] = [];
        const addOffer = (sellerId: string, factor: number) => {
          const stock: Record<string, number> = {};
          for (const s of sizes) stock[s] = r() > 0.2 ? Math.floor(r() * 12) + 1 : 0;
          const price = roundPrice(base * factor);
          const onSale = r() > 0.6;
          offers.push({
            sellerId,
            price,
            wasPrice: onSale ? roundPrice(price * (1.2 + r() * 0.3)) : undefined,
            stock,
            express: r() > 0.35,
          });
        };
        if (r() > 0.4) addOffer("athleap", 1);
        const extra = 1 + Math.floor(r() * 2);
        const picked = new Set<string>();
        while (picked.size < extra) picked.add(sellerPool[Math.floor(r() * sellerPool.length)].id);
        for (const sid of picked) addOffer(sid, 0.92 + r() * 0.18);
        offers.sort((a, b) => a.price - b.price);

        out.push({
          id: String(id++),
          slug: slugify(`${name}-${col.name}`) + `-${id}`,
          name,
          brandId: brand.id,
          category: cat.id,
          gender,
          colorName: col.name,
          colors: col.colors,
          sizes,
          offers,
          rating: Math.round((3.8 + r() * 1.2) * 10) / 10,
          reviews: Math.floor(r() * 900) + 4,
          description: descriptions[cat.id],
          features: featureSets[cat.id],
          isNew: r() > 0.75,
          bestseller: r() > 0.8,
        });
      }
    }
  }
  return out;
}

export const products: Product[] = generate();

// ---------- helpers ----------

export const getBrand = (id: string) => brands.find((b) => b.id === id);
export const getSeller = (id: string) => sellers.find((s) => s.id === id);
export const getProduct = (slug: string) => products.find((p) => p.slug === slug);
export const getProductById = (id: string) => products.find((p) => p.id === id);
export const getCategory = (id: string) => categories.find((c) => c.id === id);

/** The lowest-priced offer, shown as the default "buy box" (like most marketplaces). */
export function bestOffer(p: Product): Offer {
  return p.offers[0];
}

export function inStockSizes(p: Product): string[] {
  return p.sizes.filter((s) => p.offers.some((o) => (o.stock[s] ?? 0) > 0));
}

export function sellerProducts(sellerId: string) {
  return products.filter((p) => p.offers.some((o) => o.sellerId === sellerId));
}

export const allSizes = Array.from(
  new Set([...sizeSets.apparel, ...sizeSets.kids, ...sizeSets.shoesWomen, ...sizeSets.shoesMen, ...sizeSets.shoesKids])
);
