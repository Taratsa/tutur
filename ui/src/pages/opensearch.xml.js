import { absoluteRoute } from "../lib/site.js";

export const prerender = false;

export function GET() {
  const search = `${absoluteRoute("/search/")}?q={searchTerms}`;
  const self = absoluteRoute("/opensearch.xml");
  const icon = absoluteRoute("/favicon-32x32.png");
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/">
  <ShortName>Tutur</ShortName>
  <Description>Cari arti, kata baku, sinonim, dan antonim Bahasa Indonesia di Tutur.</Description>
  <InputEncoding>UTF-8</InputEncoding>
  <Image width="32" height="32" type="image/png">${icon}</Image>
  <Url type="text/html" method="get" template="${search}"/>
  <Url type="application/opensearchdescription+xml" rel="self" template="${self}"/>
</OpenSearchDescription>
`;
  return new Response(body, {
    headers: {
      "Content-Type": "application/opensearchdescription+xml; charset=utf-8",
      "Cache-Control": "public, max-age=86400",
    },
  });
}
