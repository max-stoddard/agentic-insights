# Pricing release automation

**Pricing catalog sync** checks Portkey daily at 06:17 UTC and can also run manually. When model entries or token prices change, it validates the patch on Linux, macOS, and Windows, runs the package smoke test, then pushes the validated commit to `main` and creates its release tag in one atomic push. It dispatches **Release** with that tag and waits for the result.

## Repository setup

1. Enable **Pricing catalog sync** in the repository’s **Actions** tab. GitHub disables scheduled workflows in public repositories after 60 days without repository activity.
2. Allow the workflow token to push the validated commit and tag under the repository’s branch and tag rules.
3. Configure npm trusted publishing for this repository’s `.github/workflows/release.yml` workflow.

## Recovering a release

If the version on `main` is missing from npm, the next sync retries **Release** for its existing tag before checking Portkey. The tag must point to a commit on `main`. To retry sooner, run **Release** on `main` and enter the existing tag as `tag_name`.

The pricing workflow uploads a report for each Portkey check. If the source fails validation, the workflow opens or updates a `pricing-source-unavailable` issue and closes it after a successful check.
