export const EMIRATES = ["Dubai", "Abu Dhabi", "Sharjah", "Ajman", "Umm Al Quwain", "Ras Al Khaimah", "Fujairah"] as const;

export const GENDERS = [
  { id: "men", name: "Men" },
  { id: "women", name: "Women" },
  { id: "kids", name: "Kids" },
  { id: "unisex", name: "Unisex" },
] as const;

/** One line of shop-window copy per category slug. Categories themselves come from the API. */
export const CATEGORY_BLURB: Record<string, string> = {
  shoes: "Sneakers, runners and everyday trainers",
  jackets: "Shells, puffers and track jackets",
  tshirts: "Training and everyday tees",
  hoodies: "Fleece hoodies and sweatshirts",
  pants: "Joggers and track pants",
  shorts: "Training and running shorts",
  tracksuits: "Matching sets",
};

export const SHOE_SIZES = ["28", "29", "30", "31", "32", "33", "34", "35", "36", "37", "38", "39", "40", "41", "42", "43", "44", "45", "46"];
export const APPAREL_SIZES = ["XS", "S", "M", "L", "XL", "XXL", "4-5Y", "6-7Y", "8-9Y", "10-11Y", "12-13Y"];

export const SORTS = [
  { id: "relevance", name: "Recommended" },
  { id: "new", name: "New arrivals" },
  { id: "price-asc", name: "Price: low to high" },
  { id: "price-desc", name: "Price: high to low" },
] as const;

export const PAGE_SIZE = 24;

/** Free delivery from AED 150, otherwise AED 15 (matches the rules the API charges). */
export const FREE_DELIVERY_FROM_FILS = 15_000;
export const DELIVERY_FEE_FILS = 1_500;
export const COD_FEE_FILS = 1_000;
