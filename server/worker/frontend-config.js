// Public frontend coordinates. No credentials or order data belong here.
export const PAGES_URL = "https://ibrahimvu.github.io/shopee-spend/";
export const PAGES_ORIGIN = new URL(PAGES_URL).origin;
export const fromPages = (request) =>
  request.headers.get("Origin") === PAGES_ORIGIN;
