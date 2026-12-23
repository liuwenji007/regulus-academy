/** A miniature landscape in the same terracotta ink as the learning path. */
export const learningLandscape = `
<svg class="ra-landscape" aria-hidden="true" viewBox="0 0 460 170" fill="none">
  <defs>
    <linearGradient id="ra-mist">
      <stop stop-color="white" stop-opacity="0"/>
      <stop offset=".24" stop-color="white"/>
      <stop offset=".88" stop-color="white"/>
      <stop offset="1" stop-color="white" stop-opacity=".05"/>
    </linearGradient>
    <mask id="ra-fade"><rect width="460" height="170" fill="url(#ra-mist)"/></mask>
    <pattern id="ra-engraving" patternUnits="userSpaceOnUse" width="3" height="4" patternTransform="rotate(33)">
      <path d="M0 0v4" stroke="currentColor" stroke-width="1"/>
    </pattern>
    <path id="ra-star" d="M0-7Q1-1 6 0Q1 1 0 7Q-1 1-6 0Q-1-1 0-7" fill="currentColor"/>
    <path id="ra-ridge" d="M0 160l54-7 48-19 15 2 24-13 15 3 19-4 32 14 15-4 29-12 24-5 30-14 19-1 31-23 5 4 8-1 19 18 22 8 15 15 36 8V170H0Z"/>
  </defs>
  <g mask="url(#ra-fade)" color="var(--brand)">
    <g stroke="currentColor" stroke-width=".75" opacity=".45">
      <circle cx="268" cy="105" r="81" stroke-dasharray="1.5 4"/>
      <circle cx="268" cy="105" r="67"/>
      <path d="M85 122Q240-13 425 95M112 63l39 11 25-38 48 21 41-39"/>
    </g>
    <g fill="currentColor">
      <circle cx="112" cy="63" r="2.1"/><circle cx="151" cy="74" r="2.2"/>
      <circle cx="224" cy="57" r="2"/><circle cx="265" cy="18" r="2"/>
      <circle cx="134" cy="41" r="1"/><circle cx="158" cy="102" r="1.4"/>
      <circle cx="64" cy="94" r="1.2"/><circle cx="338" cy="32" r="1"/>
      <circle cx="400" cy="41" r="1.6"/><circle cx="318" cy="80" r="1"/>
    </g>
    <use href="#ra-star" x="176" y="36"/><use href="#ra-star" x="360" y="55"/>
    <use href="#ra-star" transform="translate(84 78) scale(.7)"/>
    <circle cx="268" cy="105" r="39" fill="#e69052"/>
    <g stroke="var(--bg)" stroke-width="1.3" opacity=".66">
      <path d="M223 105h75m-60 5h75m-80 5h78m-90 5h88m-86 5h85M214 96h39m-8-4h23m13-8h37"/>
    </g>
    <path d="M0 149l81-31 23 6 40-22 13 1 29-19 28 17 11-2 19 11 27-6 15 4 21-12 8 1 31-19 55 33 59 17v42H0Z" fill="var(--bg)"/>
    <path d="M0 149l81-31 23 6 40-22 13 1 29-19 28 17 11-2 19 11 27-6 15 4 21-12 8 1 31-19 55 33 59 17v42H0Z" fill="currentColor" opacity=".15"/>
    <use href="#ra-ridge" fill="var(--bg)"/>
    <use href="#ra-ridge" fill="currentColor" fill-opacity=".22" stroke="currentColor" stroke-opacity=".65"/>
    <use href="#ra-ridge" fill="url(#ra-engraving)" opacity=".54"/>
    <path d="M294 129l61-52-11 23-15 10 9-3-8 12-28 21 70-34 12 9-9 24-85 23Z" fill="currentColor" opacity=".35"/>
    <path d="M0 170l82-17 53-9 36-3 42 7 31 3 26-5 55-21 15-1 17-8 23-7 25 7 55 8v46Z" fill="var(--bg)"/>
    <path d="M0 170l82-17 53-9 36-3 42 7 31 3 26-5 55-21 15-1 17-8 23-7 25 7 55 8v46Z" fill="currentColor" opacity=".52"/>
    <path d="M94 170l68-13 43 2 38 5 39-6 31-2 37-11 31-4 41-14 38 10v33Z" fill="currentColor" opacity=".65"/>
    <path d="M273 170q-4-6-45-9t-5-8q30-3 17-6t-23-6q17 3 36 5t-11 8q-19 2 7 4t51 12Z" fill="var(--bg)"/>
  </g>
</svg>`
