export type WantedResponseCriteria = {
  maxBudget: number;
  make?: string;
  model?: string;
  yearMin?: number;
  yearMax?: number;
  maxMileage?: number;
  area?: string;
  radiusMiles?: number;
};

export type WantedResponseDraft = {
  year: string;
  make: string;
  model: string;
  askingPrice: string;
  mileage: string;
  city: string;
  state: string;
};

export const WANTED_MAX_ASKING_PRICE = 100_000_000;
export const WANTED_MAX_MILEAGE = 2_000_000;
export const WANTED_MIN_VEHICLE_YEAR = 1886;
export const WANTED_MAX_CITY_LENGTH = 120;

const centsFormatter = new Intl.NumberFormat("en-US", {
  useGrouping: false, maximumFractionDigits: 2,
});

function roundToCents(amount: number) {
  return Number(centsFormatter.format(amount));
}

export function isWantedAskingPrice(amount: number) {
  return Number.isFinite(amount) && amount >= 0.01 && amount <= WANTED_MAX_ASKING_PRICE &&
    roundToCents(amount) === amount;
}

export function formatWantedAskingPrice(amount: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency", currency: "USD", minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
  }).format(amount);
}

export function mileageAsMiles(mileage: number, unit: "mi" | "km" = "mi") {
  return Math.round(unit === "km" ? mileage / 1.609344 : mileage);
}

export function wantedListingAutofill(listing: {
  year: number;
  make: string;
  model: string;
  price: number;
  mileage: number;
  mileageUnit?: "mi" | "km";
  location?: { city?: string; state?: string };
}): WantedResponseDraft {
  return {
    year: String(listing.year), make: listing.make, model: listing.model,
    askingPrice: String(roundToCents(listing.price)),
    mileage: String(mileageAsMiles(listing.mileage, listing.mileageUnit)),
    city: listing.location?.city ?? "", state: listing.location?.state ?? "",
  };
}

export function wantedResponseDifferences(request: WantedResponseCriteria, form: WantedResponseDraft) {
  const notes: string[] = [];
  const year = Number(form.year);
  const askingPrice = Number(form.askingPrice);
  const mileage = Number(form.mileage);
  if (request.make && form.make.trim() && request.make.trim().toLowerCase() !== form.make.trim().toLowerCase()) notes.push("make");
  if (request.model && form.model.trim() && request.model.trim().toLowerCase() !== form.model.trim().toLowerCase()) notes.push("model");
  if (form.year && ((request.yearMin !== undefined && year < request.yearMin) || (request.yearMax !== undefined && year > request.yearMax))) notes.push("year");
  if (form.askingPrice && askingPrice > request.maxBudget) notes.push("price");
  if (form.mileage && request.maxMileage !== undefined && mileage > request.maxMileage) notes.push("mileage");
  // City/state is a general-area cue, not a precise distance calculation.
  if (request.radiusMiles && request.area && form.city.trim() && form.state.trim() &&
      `${form.city.trim()}, ${form.state.trim().toUpperCase()}`.toLowerCase() !== request.area.trim().toLowerCase())
    notes.push("location (check the requested radius)");
  return notes;
}
