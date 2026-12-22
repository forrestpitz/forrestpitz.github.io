# Intellectual Craftsmanship

Source for [intellectualcraftsmanship.com](https://intellectualcraftsmanship.com/), the personal landing page of Forrest Pitz. It's a small, theme-free Jekyll site built and deployed by GitHub Actions (`.github/workflows/pages-deploy.yml`).

## Layout of the site

| Path | What it is |
| --- | --- |
| `index.html` | Title page: portrait, introduction, and contents |
| `tools/` | Workshop index and self-contained tools, including the Behavioral Skills Assessment. |
| `projects/` | Projects index |
| `projects/career-basics/` | Career Basics table of contents, driven by `_data/career_basics.yml` |
| `_posts/` | Career Basics chapters, served at their original `/posts/<name>/` URLs |
| `_layouts/book.html` | Shared page shell: masthead, sheet, and colophon |
| `_layouts/page.html` | Chapter layout: running head, prose, Mermaid diagrams, previous and next links |
| `assets/css/book.css` | All typography and styling |

Writing links to Substack and the LinkedIn link are set in `_config.yml` (`substack`, `linkedin`).

To add a Career Basics chapter, add the Markdown file to `_posts/`, then list its slug in `_data/career_basics.yml` under both `parts` and `order`.

The assessment's default baseline is a short generic example in `tools/behavioral-skills/example-baseline.json`; replace it with a public-safe matrix when one is ready. Keep IDs stable for unchanged skills and levels so exported assessments remain comparable. The tool saves work in the current browser and exchanges versioned JSON files, with no server-side storage.

## Local preview

```
bundle install
bundle exec jekyll serve
```

Or, without a local Ruby install:

```
docker run --rm -it -p 4000:4000 -v "${PWD}:/srv/site" -w /srv/site ruby:3.1 bash -lc "bundle install && bundle exec jekyll serve --host 0.0.0.0"
```

## Credits

Background: *The George Peabody Library, Baltimore*, photograph by Carol M. Highsmith, Library of Congress (public domain). Type set in EB Garamond and IM Fell English (SIL Open Font License).
