export const EXA_REPLY = {
  requestId: "req-test",
  resolvedSearchType: "neural",
  results: [
    {
      id: "https://example.com/a",
      title: "Example A",
      url: "https://example.com/a",
      publishedDate: "2026-11-30T00:00:00.000Z",
      author: null,
      text: "Example A body text about the topic.",
      highlights: ["Example A highlight."],
    },
    { id: "https://example.org/b", title: "Example B", url: "https://example.org/b", text: "Example B body." },
  ],
  costDollars: { total: 0.005 },
};

export const BRAVE_REPLY = {
  type: "search",
  query: { original: "test query", more_results_available: true },
  web: {
    type: "search",
    results: [
      {
        title: "Brave Result",
        url: "https://example.com/brave",
        description: "A <strong>snippet</strong> from Brave.",
        extra_snippets: ["More text."],
        language: "en",
      },
    ],
  },
};

export const TAVILY_REPLY = {
  query: "test query",
  answer: null,
  images: [],
  results: [
    { title: "Tavily Result", url: "https://example.com/tavily", content: "Tavily content.", score: 0.9, raw_content: null },
  ],
  response_time: 0.8,
};

export const GOOGLE_REPLY = {
  candidates: [
    {
      content: { role: "model", parts: [{ text: "Example answer from Gemini." }] },
      finishReason: "STOP",
      groundingMetadata: {
        webSearchQueries: ["test query"],
        searchEntryPoint: {
          renderedContent: '<style>.chip{color:#1f1f1f}</style><div class="container"><a class="chip" href="https://www.google.com/search?q=test+query">test query</a></div>',
        },
        groundingChunks: [
          { web: { uri: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/test", title: "example.com" } },
        ],
        groundingSupports: [{ segment: { startIndex: 0, endIndex: 26, text: "Example answer from Gemini" }, groundingChunkIndices: [0] }],
      },
    },
  ],
  modelVersion: "gemini-flash-lite-latest",
};

export const SEARXNG_REPLY = {
  query: "test query",
  number_of_results: 0,
  results: [
    { url: "https://example.com/searx", title: "SearXNG Result", content: "From SearXNG.", engine: "duckduckgo", score: 1 },
    { url: "javascript:alert(1)", title: "Not a page", content: "" },
  ],
  answers: [],
  suggestions: [],
  unresponsive_engines: [],
};
