# Keeping portals.yml live

`portals.yml` lists the employers and job boards that your search reads. Callback writes it when you set up and adds employers to it. This page is for changing it by hand, and for finding out why an employer shows no jobs. An update never changes the file.

To add an employer, `node engine/discover-ats.mjs "<Company>"` finds its board and shows the entry. `--write` adds it.

## After you change it

```bash
node engine/scan.mjs --company "<Company>" --dry-run --json
```

This reads the board of one employer and prints what it found. It saves nothing and does not use Claude. It stops at a setting it does not know, and says which one. Once a week Callback also asks every board in the file whether it still answers.

## When an employer shows no jobs

- **The board answers, and is empty.** Nothing to do.
- **No reader knows the address.** The search leaves the entry out and names it. [Supported job boards](SUPPORTED_JOB_BOARDS.md) says which addresses work.
- **It is the board of somebody else:** a parent company, a branch in another country, or a company with the same name. No check notices that. Look at the titles and places that the line above prints.
