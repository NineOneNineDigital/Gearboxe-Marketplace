"use client";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { api } from "@/convex/_generated/api";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { vehicleMakes } from "@/components/ui/vehicle-filters";
import { discoveryUrl, type DiscoveryFilters } from "@/lib/discovery-url";
import { REMEMBERED_ZIP_KEY, readRememberedZip, resolvedZipUrl } from "@/lib/discovery-location";
import { lookupZip } from "@/lib/zip-location";
import { Search } from "lucide-react";
import { useMutation } from "convex/react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";

const priceRanges = [
  { label: "Any price", value: "any" },
  { label: "Under $25k", value: "0-25000" },
  { label: "$25k–$50k", value: "25000-50000" },
  { label: "$50k–$100k", value: "50000-100000" },
  { label: "$100k+", value: "100000-any" },
];

export function MarketplaceSearch() {
  const router = useRouter();
  const recordActivity = useMutation(api.discoveryAnalytics.record);
  const [make, setMake] = useState("all");
  const [price, setPrice] = useState("any");
  const [zip, setZip] = useState("");
  const [zipError, setZipError] = useState("");
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    try { setZip(readRememberedZip(window.localStorage) ?? ""); } catch { /* Browser storage is optional. */ }
  }, []);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (searching) return;
    const filters: DiscoveryFilters = {};
    if (make !== "all") filters.make = make;
    if (price !== "any") {
      const [minimum, maximum] = price.split("-");
      if (minimum !== "0") filters.minPrice = Number(minimum);
      if (maximum !== "any") filters.maxPrice = Number(maximum);
    }
    const requestedZip = zip.trim();
    setZipError("");
    if (!requestedZip) {
      void recordActivity({ kind: "nationwide_view" }).catch(() => {});
      router.push(discoveryUrl(filters));
      return;
    }
    setSearching(true);
    try {
      const location = await lookupZip(requestedZip);
      try { window.localStorage.setItem(REMEMBERED_ZIP_KEY, requestedZip); } catch { /* Search still works without storage. */ }
      void recordActivity({ kind: "zip_entry" }).catch(() => {});
      router.push(resolvedZipUrl(filters, "newest", requestedZip, location));
    } catch (error) {
      setZipError(error instanceof Error ? error.message : "ZIP lookup is unavailable. Try again.");
    } finally {
      setSearching(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-2xl border border-black/10 bg-white p-3 text-[hsl(var(--midnight))] shadow-[0_24px_70px_hsl(var(--midnight)/0.24)]"
    >
      <div className="grid gap-2 sm:grid-cols-2 sm:items-end">
        <div className="px-2 py-1 sm:col-span-2">
          <Label className="mb-2 block" htmlFor="marketplace-zip">
            Search near your ZIP
          </Label>
          <input id="marketplace-zip" inputMode="numeric" autoComplete="postal-code" maxLength={5} value={zip} onChange={(event) => { setZip(event.target.value); setZipError(""); }} aria-invalid={Boolean(zipError)} aria-describedby={zipError ? "marketplace-zip-error" : "marketplace-zip-help"} className="h-10 w-full rounded-lg border border-input bg-[hsl(var(--bone))] px-3 text-sm" placeholder="e.g. 27601" />
          <p id="marketplace-zip-help" className="mt-1 text-xs text-muted-foreground">Leave blank to browse nationwide. Nearby searches start at 50 miles.</p>
          {zipError && <p id="marketplace-zip-error" role="alert" className="mt-1 text-xs text-destructive">{zipError}</p>}
        </div>
        <div className="px-2 py-1">
          <Label className="mb-2 block" htmlFor="marketplace-make">
            Make
          </Label>
          <Select value={make} onValueChange={setMake}>
            <SelectTrigger id="marketplace-make" className="border-0 bg-[hsl(var(--bone))] shadow-none">
              <SelectValue placeholder="All makes" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All makes</SelectItem>
              {vehicleMakes.map((vehicleMake) => (
                <SelectItem key={vehicleMake} value={vehicleMake}>
                  {vehicleMake}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="px-2 py-1">
          <Label className="mb-2 block" htmlFor="marketplace-price">
            Price
          </Label>
          <Select value={price} onValueChange={setPrice}>
            <SelectTrigger id="marketplace-price" className="border-0 bg-[hsl(var(--bone))] shadow-none">
              <SelectValue placeholder="Any price" />
            </SelectTrigger>
            <SelectContent>
              {priceRanges.map((range) => (
                <SelectItem key={range.value} value={range.value}>
                  {range.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button type="submit" size="lg" disabled={searching} className="h-12 w-full sm:col-span-2">
          <Search className="h-4 w-4" /> {searching ? "Finding ZIP…" : "Search cars"}
        </Button>
      </div>
    </form>
  );
}
