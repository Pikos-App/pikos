export default {
  plugins: {
    // Flattened in dev as in a build: WebKit never re-applies a nested `:hover` on pointer move, so
    // unflattened, the dev server and every e2e run drew no hover style at all.
    "@tailwindcss/postcss": { optimize: { minify: false } },
  },
};
