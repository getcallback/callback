// Every <ReactMarkdown> spreads this in, and tests/lib/markdown-images.test.mjs checks that.
// A model wrote the text from an untrusted posting: an image address in it is requested as soon as the page shows, with whatever
// the model put in the query. Links stay, because they go out only on a click.
export const noMarkdownImages = { disallowedElements: ["img"] };
