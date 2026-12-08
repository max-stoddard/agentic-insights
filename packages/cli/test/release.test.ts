import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "../../..");

function readJson(relativePath: string) {
  return JSON.parse(fs.readFileSync(path.join(repoRoot, relativePath), "utf8"));
}

describe("release metadata", () => {
  it("keeps workspace versions aligned", () => {
    const rootPackage = readJson("package.json");
    const cliPackage = readJson("packages/cli/package.json");
    const serverPackage = readJson("apps/server/package.json");
    const webPackage = readJson("apps/web/package.json");
    const sharedPackage = readJson("packages/shared/package.json");

    expect(rootPackage.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(cliPackage.version).toBe(rootPackage.version);
    expect(serverPackage.version).toBe(rootPackage.version);
    expect(webPackage.version).toBe(rootPackage.version);
    expect(sharedPackage.version).toBe(rootPackage.version);
    expect(serverPackage.dependencies["@agentic-insights/shared"]).toBe(rootPackage.version);
    expect(webPackage.dependencies["@agentic-insights/shared"]).toBe(rootPackage.version);
  });

  it("includes release notes for the current tag", () => {
    const cliPackage = readJson("packages/cli/package.json");
    const releaseNotesPath = path.join(repoRoot, ".github", "release-notes", `v${cliPackage.version}.md`);

    expect(fs.existsSync(releaseNotesPath)).toBe(true);
    expect(fs.readFileSync(releaseNotesPath, "utf8")).toContain(`# Agentic Insights ${cliPackage.version}`);
  });

  it("publishes the CLI under the expected npm package and GitHub repository", () => {
    const rootPackage = readJson("package.json");
    const cliPackage = readJson("packages/cli/package.json");

    expect(rootPackage.name).toBe("agentic-insights-workspace");
    expect(rootPackage.scripts.build).toContain("-w agentic-insights");
    expect(rootPackage.scripts.test).toContain("-w agentic-insights");
    expect(rootPackage.scripts.lint).toContain("-w agentic-insights");
    expect(rootPackage.scripts.lint).toContain("eslint scripts");
    expect(rootPackage.scripts["pack:cli"]).toBe("npm pack -w agentic-insights");

    expect(cliPackage.name).toBe("agentic-insights");
    expect(cliPackage.bin).toEqual({
      "agentic-insights": "dist/index.js"
    });
    expect(cliPackage.repository).toEqual({
      type: "git",
      url: "git+https://github.com/max-stoddard/agentic-insights.git",
      directory: "packages/cli"
    });
    expect(cliPackage.homepage).toBe("https://github.com/max-stoddard/agentic-insights#readme");
    expect(cliPackage.bugs.url).toBe("https://github.com/max-stoddard/agentic-insights/issues");
  });

  it("keeps release workflow wired to npm trusted publishing and GitHub Releases", () => {
    const releaseWorkflow = fs.readFileSync(path.join(repoRoot, ".github", "workflows", "release.yml"), "utf8");

    expect(releaseWorkflow).toContain("id-token: write");
    expect(releaseWorkflow).toContain("workflow_dispatch:");
    expect(releaseWorkflow).toContain("tag_name:");
    expect(releaseWorkflow).toContain("ref: ${{ inputs.tag_name }}");
    expect(releaseWorkflow).toContain("fetch-depth: 0");
    expect(releaseWorkflow).toContain("npm config delete always-auth --location=user || true");
    expect(releaseWorkflow).toContain("Check npm publish status");
    expect(releaseWorkflow).toContain('npm view "${PACKAGE_NAME}@${PACKAGE_VERSION}" version --registry https://registry.npmjs.org');
    expect(releaseWorkflow).toContain("steps.npm_status.outputs.exists != 'true'");
    expect(releaseWorkflow).toContain("npm publish -w agentic-insights --access public");
    expect(releaseWorkflow).toContain("tag_name: ${{ inputs.tag_name }}");
    expect(releaseWorkflow).toContain("softprops/action-gh-release@v2");
    expect(releaseWorkflow).not.toContain("NPM_TOKEN");
    expect(releaseWorkflow).not.toContain("npm.pkg.github.com");
    expect(releaseWorkflow).not.toContain("workflow_call:");
  });

  it("defines unattended daily pricing validation and atomic release", () => {
    const ciWorkflow = fs.readFileSync(path.join(repoRoot, ".github", "workflows", "ci.yml"), "utf8");
    const syncWorkflow = fs.readFileSync(path.join(repoRoot, ".github", "workflows", "pricing-sync.yml"), "utf8");
    const releaseDispatch = fs.readFileSync(path.join(repoRoot, "scripts", "dispatch-release.sh"), "utf8");
    const releasePreparation = fs.readFileSync(
      path.join(repoRoot, "apps", "server", "src", "pricing-release-preparation.ts"),
      "utf8"
    );

    expect(syncWorkflow).toContain('cron: "17 6 * * *"');
    expect(syncWorkflow).toContain("workflow_dispatch:");
    expect(releasePreparation).toContain("chore [MS]: refresh model pricing");
    expect(syncWorkflow).toContain("ubuntu-latest");
    expect(syncWorkflow).toContain("macos-latest");
    expect(syncWorkflow).toContain("windows-latest");
    expect(syncWorkflow).toContain("npm run test:pack");
    expect(syncWorkflow).toContain("git push --atomic origin");
    expect(syncWorkflow).toContain('"HEAD:main"');
    expect(syncWorkflow).toContain("Main changed during validation");
    expect(syncWorkflow).toContain("${{ runner.temp }}/pricing-release.patch");
    expect(syncWorkflow).toContain("${{ runner.temp }}/pricing-release-report.json");
    expect(syncWorkflow).not.toContain("pricing-release-*");
    expect(syncWorkflow).toContain("pricing-source-unavailable");
    expect(syncWorkflow).toContain("gh issue close");
    expect(syncWorkflow).toContain('git merge-base --is-ancestor "refs/tags/${TAG_NAME}^{commit}" HEAD');
    expect(syncWorkflow.match(/bash scripts\/dispatch-release\.sh "\$TAG_NAME"/g)).toHaveLength(2);
    expect(syncWorkflow).toContain("GH_REPO: ${{ github.repository }}");
    expect(releaseDispatch).toContain('gh api --method POST "repos/$repo/actions/workflows/release.yml/dispatches"');
    expect(releaseDispatch).toContain("--field return_run_details=true");
    expect(releaseDispatch).toContain(".workflow_run_id");
    expect(releaseDispatch).toContain('gh run watch "$run_id" --repo "$repo" --exit-status');
    expect(syncWorkflow).toContain("actions: write");
    expect(syncWorkflow).not.toContain("approve_suspicious");
    expect(syncWorkflow).not.toContain("gh pr");
    expect(fs.existsSync(path.join(repoRoot, ".github", "workflows", "pricing-release.yml"))).toBe(false);
    expect(fs.existsSync(path.join(repoRoot, "scripts", "report-pricing-incident.mjs"))).toBe(false);
    expect(ciWorkflow).toContain("workflow-lint:");
    expect(ciWorkflow).toContain("actionlint_${ACTIONLINT_VERSION}_linux_amd64.tar.gz");
    expect(ciWorkflow).toContain("8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8");
  });

  it("does not maintain a second registry package", () => {
    expect(fs.existsSync(path.join(repoRoot, "packages", "cli", "scripts", "prepare-github-package.mjs"))).toBe(false);
  });
});
