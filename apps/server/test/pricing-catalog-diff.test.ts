import { describe, expect, it } from "vitest";
import {
  REQUIRED_PRICING_PROVIDERS,
  diffPricingCatalogs,
  validateSourceRevision
} from "../src/pricing-catalog-diff.js";
import type { GeneratedPricingCatalog } from "../src/pricing-catalog-transform.js";

const REVISION = "0123456789abcdef0123456789abcdef01234567";

function catalog(
  overrides: Partial<Record<string, Array<{ model: string; input: number; cached?: number; output: number }>>> = {}
): GeneratedPricingCatalog {
  const providers = Object.fromEntries(
    REQUIRED_PRICING_PROVIDERS.map((provider) => [
      provider,
      [{ model: `${provider}-model`, input: 1, cached: 0.1, output: 2 }]
    ])
  );
  Object.assign(providers, overrides);
  const providerSources = Object.keys(providers)
    .sort()
    .map((provider) => ({
      provider,
      fileName: `${provider}.json`,
      sourceUrl: `https://raw.githubusercontent.com/Portkey-AI/models/${REVISION}/pricing/${provider}.json`,
      sourceLabel: `Portkey pricing: ${provider}.json`
    }));
  const entries = Object.entries(providers)
    .flatMap(([provider, models]) =>
      models.map((model) => ({
        provider,
        model: model.model,
        inputUsdPerMillion: model.input,
        cachedInputUsdPerMillion: model.cached ?? 0,
        outputUsdPerMillion: model.output,
        sourceUrl: `https://raw.githubusercontent.com/Portkey-AI/models/${REVISION}/pricing/${provider}.json`,
        sourceLabel: `Portkey pricing: ${provider}.json`
      }))
    )
    .sort((left, right) => `${left.provider}:${left.model}`.localeCompare(`${right.provider}:${right.model}`));

  return {
    metadata: {
      generatedAt: "2026-08-25T06:17:00.000Z",
      sourceRevision: REVISION,
      sourceRepoUrl: "https://github.com/Portkey-AI/models",
      sourceDirectoryUrl: `https://github.com/Portkey-AI/models/tree/${REVISION}/pricing`,
      licenseUrl: `https://raw.githubusercontent.com/Portkey-AI/models/${REVISION}/LICENSE`,
      providerCount: providerSources.length,
      modelCount: entries.length
    },
    providerSources,
    entries
  };
}

describe("pricing catalog validation and changes", () => {
  it("ignores metadata-only changes", () => {
    const candidate = catalog();
    candidate.metadata.generatedAt = "2026-08-26T06:17:00.000Z";

    expect(diffPricingCatalogs(catalog(), candidate)).toEqual({
      sourceRevision: REVISION,
      generatedAt: "2026-08-26T06:17:00.000Z",
      decision: "no-change",
      providerSummaries: [],
      totalCatalogChangeCount: 0
    });
  });

  it("accepts additions, removals, and repricing across every provider", () => {
    const current = catalog({
      extra: [
        { model: "removed", input: 1, output: 2 },
        { model: "repriced", input: 1, output: 2 }
      ]
    });
    const candidate = catalog({
      extra: [
        { model: "repriced", input: 100, output: 0 },
        { model: "added", input: 1, output: 2 }
      ]
    });

    expect(diffPricingCatalogs(current, candidate)).toMatchObject({
      decision: "changed",
      providerSummaries: [{ provider: "extra", added: 1, removed: 1, repriced: 1 }],
      totalCatalogChangeCount: 3
    });
  });

  it("accepts large valid updates without approval", () => {
    const candidate = catalog({
      openai: Array.from({ length: 30 }, (_, index) => ({
        model: index === 0 ? "openai-model" : `new-${index}`,
        input: 10,
        cached: 0,
        output: 20
      }))
    });

    expect(diffPricingCatalogs(catalog(), candidate)).toMatchObject({
      decision: "changed",
      providerSummaries: [{ provider: "openai", added: 29, removed: 0, repriced: 1 }]
    });
  });

  it("validates optional exact source revisions", () => {
    expect(() => validateSourceRevision(null)).not.toThrow();
    expect(() => validateSourceRevision("main")).toThrow(/exact 40-64/);
    expect(() => validateSourceRevision(REVISION)).not.toThrow();
  });

  it.each([
    [
      "missing required provider",
      () => {
        const value = catalog();
        value.providerSources = value.providerSources.filter((source) => source.provider !== "google");
        value.entries = value.entries.filter((entry) => entry.provider !== "google");
        value.metadata.providerCount -= 1;
        value.metadata.modelCount -= 1;
        return value;
      }
    ],
    [
      "duplicate identity",
      () => {
        const value = catalog();
        value.entries.push({ ...value.entries[0]! });
        value.metadata.modelCount += 1;
        return value;
      }
    ],
    [
      "negative price",
      () => {
        const value = catalog();
        value.entries[0]!.inputUsdPerMillion = -1;
        return value;
      }
    ],
    [
      "unpinned source",
      () => {
        const value = catalog();
        value.entries[0]!.sourceUrl = "https://raw.githubusercontent.com/Portkey-AI/models/main/pricing/anthropic.json";
        return value;
      }
    ],
    [
      "invalid revision",
      () => {
        const value = catalog();
        value.metadata.sourceRevision = "main";
        return value;
      }
    ],
    [
      "invalid timestamp",
      () => {
        const value = catalog();
        value.metadata.generatedAt = "not-a-date";
        return value;
      }
    ],
    [
      "incorrect model count",
      () => {
        const value = catalog();
        value.metadata.modelCount += 1;
        return value;
      }
    ],
    [
      "non-finite price",
      () => {
        const value = catalog();
        value.entries[0]!.outputUsdPerMillion = Number.POSITIVE_INFINITY;
        return value;
      }
    ],
    [
      "unpinned provider source",
      () => {
        const value = catalog();
        value.providerSources[0]!.sourceUrl =
          "https://raw.githubusercontent.com/Portkey-AI/models/main/pricing/anthropic.json";
        return value;
      }
    ]
  ])("rejects unusable catalog: %s", (_label, buildCandidate) => {
    expect(() => diffPricingCatalogs(catalog(), buildCandidate())).toThrow(/catalog is unusable/);
  });

  it("grandfathers unchanged case collisions but rejects new ones", () => {
    const existingCollision = {
      extra: [
        { model: "Model-A", input: 1, output: 2 },
        { model: "model-a", input: 1.5, output: 3 }
      ]
    };
    expect(diffPricingCatalogs(catalog(existingCollision), catalog(existingCollision)).decision).toBe("no-change");

    const candidate = catalog(existingCollision);
    expect(() =>
      diffPricingCatalogs(catalog({ extra: [{ model: "Model-A", input: 1, output: 2 }] }), candidate)
    ).toThrow(/New or changed duplicate pricing identity: extra:model-a/);
  });
});
