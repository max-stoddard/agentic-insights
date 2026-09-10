import type { PricingEntry } from "@agentic-insights/shared";
import type { GeneratedPricingCatalog } from "./pricing-catalog-transform.js";

export const REQUIRED_PRICING_PROVIDERS = ["anthropic", "dashscope", "google", "openai", "openrouter"] as const;

export interface PricingProviderSummary {
  provider: string;
  added: number;
  removed: number;
  repriced: number;
}

export interface PricingCatalogDiffReport {
  sourceRevision: string;
  generatedAt: string;
  decision: "no-change" | "changed";
  providerSummaries: PricingProviderSummary[];
  totalCatalogChangeCount: number;
}

const PRICE_FIELDS = ["inputUsdPerMillion", "cachedInputUsdPerMillion", "outputUsdPerMillion"] as const;

export function validateSourceRevision(sourceRevision: string | null): void {
  if (sourceRevision && !/^[a-f0-9]{40,64}$/i.test(sourceRevision)) {
    throw new Error("Portkey source revision must be an exact 40-64 character hexadecimal commit SHA.");
  }
}

function entryKey(entry: PricingEntry): string {
  return `${entry.provider.trim().toLowerCase()}:${entry.model.trim().toLowerCase()}`;
}

function priceSignature(entry: PricingEntry): string {
  return PRICE_FIELDS.map((field) => entry[field]).join(":");
}

function getDuplicateSignatures(catalog: GeneratedPricingCatalog): Map<string, string> {
  const groupedEntries = new Map<string, PricingEntry[]>();
  for (const entry of catalog.entries) {
    const key = entryKey(entry);
    const entries = groupedEntries.get(key) ?? [];
    entries.push(entry);
    groupedEntries.set(key, entries);
  }

  return new Map(
    [...groupedEntries.entries()]
      .filter(([, entries]) => entries.length > 1)
      .map(([key, entries]) => [
        key,
        JSON.stringify(
          entries
            .map((entry) => [entry.model, ...PRICE_FIELDS.map((field) => entry[field])])
            .sort((left, right) => String(left[0]).localeCompare(String(right[0])))
        )
      ])
  );
}

function validateCatalog(current: GeneratedPricingCatalog, catalog: GeneratedPricingCatalog): string[] {
  const failures: string[] = [];
  const providers = new Set(catalog.providerSources.map((source) => source.provider));
  const currentDuplicateSignatures = getDuplicateSignatures(current);
  const candidateDuplicateSignatures = getDuplicateSignatures(catalog);

  if (!/^[a-f0-9]{40,64}$/i.test(catalog.metadata.sourceRevision)) {
    failures.push("The candidate catalog does not identify an exact Portkey commit SHA.");
  }
  if (!Number.isFinite(Date.parse(catalog.metadata.generatedAt))) {
    failures.push("The candidate catalog has an invalid generatedAt timestamp.");
  }
  if (catalog.metadata.providerCount !== catalog.providerSources.length) {
    failures.push("The provider count does not match the generated provider sources.");
  }
  if (catalog.metadata.modelCount !== catalog.entries.length) {
    failures.push("The model count does not match the generated pricing entries.");
  }

  for (const provider of REQUIRED_PRICING_PROVIDERS) {
    if (!providers.has(provider) || !catalog.entries.some((entry) => entry.provider === provider)) {
      failures.push(`Required provider ${provider} is missing or empty.`);
    }
  }

  for (const source of catalog.providerSources) {
    if (!source.sourceUrl.includes(`/${catalog.metadata.sourceRevision}/`)) {
      failures.push(`Unpinned provider source URL for ${source.provider}.`);
    }
  }

  for (const [key, signature] of candidateDuplicateSignatures) {
    if (currentDuplicateSignatures.get(key) !== signature) {
      failures.push(`New or changed duplicate pricing identity: ${key}.`);
    }
  }

  for (const entry of catalog.entries) {
    const key = entryKey(entry);
    for (const field of PRICE_FIELDS) {
      if (!Number.isFinite(entry[field]) || entry[field] < 0) {
        failures.push(`Invalid ${field} for ${key}.`);
      }
    }

    if (!entry.sourceUrl.includes(`/${catalog.metadata.sourceRevision}/`)) {
      failures.push(`Unpinned source URL for ${key}.`);
    }
  }

  return [...new Set(failures)].sort();
}

function summarizeChanges(
  current: GeneratedPricingCatalog,
  candidate: GeneratedPricingCatalog
): PricingProviderSummary[] {
  const currentEntries = new Map(current.entries.map((entry) => [entryKey(entry), entry]));
  const candidateEntries = new Map(candidate.entries.map((entry) => [entryKey(entry), entry]));
  const summaries = new Map<string, PricingProviderSummary>();

  for (const key of new Set([...currentEntries.keys(), ...candidateEntries.keys()])) {
    const before = currentEntries.get(key);
    const after = candidateEntries.get(key);
    const provider = (after ?? before)!.provider;
    const summary = summaries.get(provider) ?? { provider, added: 0, removed: 0, repriced: 0 };

    if (!before) {
      summary.added += 1;
    } else if (!after) {
      summary.removed += 1;
    } else if (priceSignature(before) !== priceSignature(after)) {
      summary.repriced += 1;
    } else {
      continue;
    }

    summaries.set(provider, summary);
  }

  return [...summaries.values()].sort((left, right) => left.provider.localeCompare(right.provider));
}

export function diffPricingCatalogs(
  current: GeneratedPricingCatalog,
  candidate: GeneratedPricingCatalog
): PricingCatalogDiffReport {
  const failures = validateCatalog(current, candidate);
  if (failures.length > 0) {
    throw new Error(`Portkey pricing catalog is unusable:\n- ${failures.join("\n- ")}`);
  }

  const providerSummaries = summarizeChanges(current, candidate);
  const totalCatalogChangeCount = providerSummaries.reduce(
    (total, summary) => total + summary.added + summary.removed + summary.repriced,
    0
  );

  return {
    sourceRevision: candidate.metadata.sourceRevision,
    generatedAt: candidate.metadata.generatedAt,
    decision: totalCatalogChangeCount === 0 ? "no-change" : "changed",
    providerSummaries,
    totalCatalogChangeCount
  };
}
