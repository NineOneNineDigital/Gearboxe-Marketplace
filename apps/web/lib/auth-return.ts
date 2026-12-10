// Allow only supported local return destinations.
export function listingReturnPath(search: string): string {
  const path = new URLSearchParams(search).get("next");
  if (path && (/^\/vehicles\/[a-z0-9]+(?:\?offer=1)?$/i.test(path) || /^\/myAccount\/new-listing(?:\?edit=[a-z0-9]+)?$/.test(path))) return path;
  if (path && /^\/myAccount\/messages\/[a-z0-9]+\/[a-z0-9]+$/i.test(path)) return path;
  if (path && /^\/myAccount\/messages\?offer=[a-z0-9]+$/i.test(path)) return path;
  if (path === "/myAccount/my-requests") return path;
  return "/myAccount";
}

export function policyConsentPath(search: string): string {
  return `/accept-policies?next=${encodeURIComponent(listingReturnPath(search))}`;
}

export function listingEditorSignInPath(editId: string | null): string {
  const destination = editId && /^[a-z0-9]+$/i.test(editId)
    ? `/myAccount/new-listing?edit=${editId}`
    : "/myAccount/new-listing";
  return `/sign-in?next=${encodeURIComponent(destination)}`;
}

// Sign-in may resume a pending signup's consent handoff. Rebuild the nested
// path rather than trusting a URL supplied in the outer `next` parameter. A
// signup intent is deliberately dropped: signing in may switch accounts.
export function signInReturnPath(search: string): string {
  const next = new URLSearchParams(search).get("next");
  if (!next?.startsWith("/accept-policies?")) return listingReturnPath(search);
  const nested = new URLSearchParams(next.slice("/accept-policies?".length));
  if ([...nested.keys()].some(key => key !== "next" && key !== "policyIntent") ||
      nested.getAll("next").length !== 1 || nested.getAll("policyIntent").length > 1) return "/myAccount";
  return policyConsentPath(`?${nested.toString()}`);
}
