# Release notes — v0.8.0

## LinkedIn hiring posts and the LinearBits Jobs database

- **Clip hiring posts.** Open a LinkedIn post (or scroll the feed until the hiring post is in view, or select text inside it) and the companion reads the role, company, location, the author, and any employer apply link. When a post names several roles, pick one from the chips under the author.
- **Already in our database?** Before you save, the job card checks the LinearBits Jobs catalog: an exact match (same apply link or ATS posting id), a strong match (same company, title and location), possible matches to pick from, or "New to our jobs database". A match shows what the catalog adds (posted pay, work mode, seniority), the employer's apply page, and other open roles at the company.
- **Richer saves.** A save links the application to the matching catalog job, keeps the employer apply link and the post's author, and carries visa sponsorship, on-site days, relocation, applicant count, and posting-health signals into the pipeline. The card lists the fields a save will carry.
- **Sharper LinkedIn job pages.** Title and company fall back to the page title when LinkedIn changes its layout; workplace, employment type and pay come from the job-insight pills; the hiring team is clipped as contacts.

## A calmer, brighter workspace

- The LinearBits brand colors (green, aqua, sky) are the new default accent, matching the Jobs web app. Indigo and the other accents stay in Settings → Appearance.
- A soft aurora background that settles into a light mint tint (deep teal in dark mode), frosted cards and tab bar, and a steadier app bar.

## Fixes

- The accent picker no longer moves several steps per arrow key after you change accents.
- Saves never exceed the API's 8 KiB detection limit; optional insight blocks are dropped first.
