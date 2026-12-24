// Woodcut parts shared by the welcome screen and the lesson cards. Each language has its own scene.
export const scenes = `
  <defs>
    <pattern id="hatch" width="4" height="4" patternUnits="userSpaceOnUse"><path d="M0 4 4 0" stroke-width=".8"/></pattern>
    <g id="pine" fill="currentColor"><path d="M0 1v-38m0 0-5 14 4-2-7 12 6-2-9 12Q0-7 11-3L2-15l6 2-7-12 4 2Z"/></g>
    <g id="column" fill="var(--paper)"><path d="M-6 0H6L4 5l1 34h2v3H-7v-3h2l1-34Z"/><path d="M-2 6v32M1 6v32M3 6v32m-7-33h8m-9 34H5"/></g>
  </defs>
  <g id="land">
  <path d="M60 71h55m-23-6h51m-15 6h25m93-23h51m-37-5h21m-1 11h36M38 99h25m244-18h45m-32 6h14"/>
  <path fill="var(--paper)" d="m19 127 56-29 10 3 38-22 21 8 24-14 44 31 33-20 20 8 29-23 47 37 27 6 18 15"/>
  <path fill="url(#hatch)" d="m24 126 51-28-7 9 17-6 38-22-21 25 14-5-28 26m28-3 52-49-14 23 12-4-20 26m85-5 63-44-14 20 9-4-32 31m65-21 19 11 26 6 13 12-40-13Z"/>
  <path d="m115 93 8-14 23 20m-13-13 15 10m151-16 15 15-9-4 19 15M42 129h319"/>
  <path d="M19 129h364M51 135h85m17 0h101m16 0h65M90 141h78m40 0h86m-160 6h92m-56 6h35m40-6h12"/>
  </g>
  <path id="birds" d="M122 38q8-1 11 5 1-7 10-9m-2 14q6-1 9 4 1-5 8-7m-53 5q5 0 7 3 1-4 5-5"/>
  <g id="pines"><use href="#pine" x="68" y="129"/><use href="#pine" transform="translate(86 129) scale(1.45)"/><use href="#pine" x="102" y="129"/><use href="#pine" x="304" y="129"/><use href="#pine" transform="translate(320 129) scale(1.4)"/><use href="#pine" x="335" y="129"/></g>
  <g id="scene-norse">
    <path fill="var(--paper)" d="M191 107V27h3v80m-1-78 29 6-29 4Z"/>
    <path fill="#b85a38" d="M151 43q20 31 0 59 46-11 85 0 22-30 2-59Z"/>
    <path fill="var(--paper)" d="M164 43q20 30 1 56l12-1q18-27 0-55Zm26 0q18 27 1 54h13q16-26-1-54Zm26 0q17 27 1 56l12 2q19-28 0-58Z"/>
    <path d="m149 42 92 1m-87 1-22 72 19-14m88-58 21 64-26-7"/>
    <path fill="currentColor" d="M118 100q7 20 76 15t70-23q-2-8-7-5l3 3-8 2q-1-10 10-9 13 2 4 20-6 16-28 25h-78q-26-1-42-28Z"/>
    <path d="M138 116q55 16 114-3" stroke="var(--paper)"/>
    ${Array.from({ length: 7 }, (_, i) => `<circle cx="${158 + i * 12}" cy="118" r="5" fill="var(--paper)"/><circle cx="${158 + i * 12}" cy="118" r="1"/>`).join("")}
  </g>
  <g id="scene-latin">
    <path fill="currentColor" d="M145 77h110v46H145z"/>
    ${[150,170,190,210,230,250].map(x => `<use href="#column" x="${x}" y="77"/>`).join("")}
    <path fill="var(--paper)" d="M134 69 200 37l66 32h-5v8H139v-8Zm0 0h132m-116-4 50-23 50 23Zm-10 54h120v5H140zm4 0v-4h112v4"/>
    <path d="M140 73h119M179 61l21-12 21 12" stroke-width="3"/>
  </g>
  <g id="scene-farsi" fill="var(--paper)">
    <path d="M155 102q-10-30 13-43 23-12 32-31 9 19 32 31 23 13 13 43Z"/>
    <path d="M200 19v81m0-71q-10 25-27 38-9 12-4 31m31-69q10 25 27 38 9 12 4 31M200 29q-28 42-13 70m13-70q28 42 13 70"/>
    <path d="M140 128V97h120v31Zm25 0V85h70v43Zm-39 0 3-62-4-5h15l-4 5 3 62m122 0 3-62-4-5h15l-4 5 3 62M127 61l5-19 6 19m124 0 5-19 6 19"/>
    <path fill="url(#hatch)" d="M177 128v-12q0-13 23-24 23 11 23 24v12Zm-31 0v-15l7-9 7 9v15m80 0v-15l7-9 7 9v15"/>
  </g>
  <g id="scene-dothraki">
    <path fill="var(--paper)" d="M19 127q48-29 112-17t115-2q84-20 137 19v2H19Z"/>
    <path d="M53 118q34-12 74-3m144-1q32-9 62-2m-254 9h23m172-2h21m-171 4h34"/>
    <g fill="currentColor">
      <path d="M146 98q-14-4-25 9 12-3 15-1-12 9-21 4 10 12 29-4l11-7"/>
      <path d="M142 102q5-22 26-18 35 9 48-12 9-16 24-13l6-7 1 9 14 13-4 6-18-5q-3 10-8 19l18-3 12 18-6-1-9-11-19 6 5 11 15 12h-8l-19-13-8-12q-16 7-34 3l-15 11-7 13h-7l8-17 6-9-12 7-15 3-11 13-7-1 13-17Z"/>
      <path d="m179 84 4-28 9-11 9 5 6 14 17 4-2 3-20-2-8-9 2 21 12 7-8 23-5 1 3-18-15-6Z"/>
      <circle cx="194" cy="38" r="8"/>
      <path d="M187 36q-11-2-15 5t-15 2q15 13 30-3M185 54q-11 19-36 20 14 6 30 1Z"/>
    </g>
    <path d="M214 66v-49m0 2q-16-9-34-1l-19-2 10 7-6 5q20-10 49 2Z" fill="#b85a38"/>
    <path d="m201 69 35 6 10-8m-83 21q15 6 22 2m-27 9 10-9m6 6 16 3 6-4m4-13q11-2 20-14m25-2 2 1" stroke="var(--paper)"/>
    <path d="m206 68q30 26 46 10m-184 50-6-10 8 6 2-11 1 14 9-7m241 8-6-9 8 6 3-9v11l6-5"/>
  </g>
  <g id="scene-quenya" fill="var(--paper)">
    <defs><g id="spire">
      <path d="M-11 0v-43l-4-7q12-13 15-40 3 27 15 40l-4 7V0Z"/>
      <path fill="url(#hatch)" d="M0-90q3 27 15 40H4Z"/>
      <path d="M-15-50h30m-26 7h22M-6 0v-29q0-5 6-11 6 6 6 11V0M0-33V0"/>
    </g></defs>
    <use href="#spire" transform="translate(200 113) scale(1.12)"/>
    <use href="#spire" transform="translate(160 116) scale(.79)"/>
    <use href="#spire" transform="translate(240 116) scale(.79)"/>
    <path d="M113 107q87-38 174 0v9q-16-5-27-8-13 5-15 21h-6q0-22-19-26-16 0-17 26h-6q-1-26-17-26-19 4-19 26h-6q-2-16-15-21l-27 8Z"/>
    <path d="M113 112q87-38 174 0m-128-15v5m12-8v5m58-5v5m12-2v5"/>
    <path fill="currentColor" d="M108 128q26-7 36-25l7 25m141 0q-26-7-36-25l-7 25"/>
    <path d="M172 110q0 17-8 19m11-22-3 22m56-19q0 17 8 19m-11-22 3 22M229 17l2 6 5 2-5 1-2 6-1-6-5-1 5-2Z"/>
  </g>
  <g id="scene-chakobsa" fill="var(--paper)">
    <g fill="none" stroke-width=".8">
      <path d="M41 77h48m-29-5h38m-31-5h14m199-21h36m-26-5h38m-11 11h25"/>
      <path d="M94 47h9m-4-4v8m77-32h6m-3-3v6m91 21h5m-2-3v6"/>
    </g>
    <path d="M19 126q41-9 76-33l20 5 29-11 26 3 15-8 14 2 13 10 31-7 36-15 15 5 14-3 25 26 50 26Z"/>
    <path fill="url(#hatch)" d="M157 107l28-25-3 8 17-6-23 23m72-9 31-26-5 11 20-6-24 22m19-4 19-21-4 11 12 3Z"/>

    <!-- A sandworm cresting the far ridge. -->
    <g stroke-width="1">
      <path fill="#d39a64" d="M64 118Q88 58 129 40l28 50q-21 2-32 26Z"/>
      <path fill="#af6539" stroke="none" d="M71 116q28-33 58-44l23 17q-17 5-28 24Z"/>
      <path fill="none" d="M121 44q-21 23 16 55M113 50q-20 20 17 55M105 56q-18 19 15 51M97 64q-14 16 16 45M90 72q-10 14 15 39M83 82q-5 14 13 29M76 93q-2 8 9 16"/>
      <path stroke="#f4cb90" stroke-width=".8" d="M122 47q-7 10-4 17m-6-9q-4 6-2 15m-7-9q-4 7 0 17m-7-9q-2 5 1 11m-7-3q-1 5 3 11"/>
      <g transform="translate(142 65) rotate(-32)">
        <ellipse rx="23" ry="29" fill="#ce905b"/>
        <ellipse rx="20.5" ry="26" fill="#283532" stroke="#73452b" stroke-width="2"/>
        <g fill="#f7dfb8" stroke="none" transform="scale(1 1.28)">
          ${Array.from({ length: 48 }, (_, i) => `<path transform="rotate(${i * 7.5})" d="M-1-20 1-20 .5-${[9, 12, 7, 11, 8][i % 5]}Z"/>`).join("")}
        </g>
      </g>
    </g>
    <path fill="none" d="M52 105q7-10 20-10m-14 8 19-4m59 0 20-6m-6 5 16-3m-81-2h3m-41 7h2"/>
    <path d="M18 129q46-27 80-27t61-6q37-7 104 22l86 11Z"/>
    <path fill="#d69a5a" d="M60 129q47-8 99-33 26-5 65 7-58-5-105 26Z"/>
    <path d="M22 129q104-4 197-25 45-10 69 0 43 17 91 25Z"/>
    <path fill="url(#hatch)" d="M141 129q56-5 110-29-14 11-25 15l64-10-43 16 57 8Z"/>

    <!-- Hood, mask and breathing tube above a ribbed stillsuit. -->
    <g transform="translate(257 99) scale(.74 .86)" stroke-width="1.05">
      <path d="M-19 5l5-45 3-5-1 6-2 1" fill="none"/>
      <path fill="#a15c38" d="M3-50q12 2 17 15t24 20l-17-1 7 6q-16-2-26-9l-11-14Z"/>
      <path fill="none" d="M10-44q10 26 30 28m-26-16q6 12 16 17m-15-11 3 7"/>
      <path fill="#243834" d="M-6-48l-5 5-1 9-5 3-1 4 4 1 7-6 1 5-2 12-4 12-4 2-1 2h9l6-13 3-6 4 7 2 11h9l-4-4-1-11-4-12 2-8 1 7-2 4 3 2 4-5-3-15-7-6Z"/>
      <path stroke="#ebd6ad" stroke-width=".85" fill="none" d="M-9-40l-1 8-5 3m12-10q-2 7 8 5l2-4m-11 6 9 1m-9 2 9 1m-12 3 13 1m-13 9 4 2m8 0 5-2M-9-9l4 1m12-1 4-1m-2-29 3 10"/>
      <path fill="#d29661" d="M-7-48q-2-11 3-14 8-3 10 5l4 10 7 9-14-5-9 2-6-3Z"/>
      <path fill="#233834" d="M-8-53q1-5 7-5l2 4-2 5-5 1Z"/>
      <path d="M-8-49q6 4 15-4m-15 6q8 2 12-2" fill="none"/>
      <path stroke="#93d4ec" stroke-width="1.2" d="M-7-54l3-.6"/>
      <path fill="none" d="M-7-52q-6 18 8 10" stroke="#243834" stroke-width="1.6"/>
    </g>
    <path d="M21 129q85 3 186-19l44-12 20 3q26 4 55 16l53 12Z"/>
    <path fill="#ca8041" d="M148 129q43-4 103-31 9 1 20 3-30 2-70 28Z"/>
    <path fill="none" d="M53 123q26-11 46-14m-16 10 16-6m118 14 34-17 8-2m-21 17 17-8m16-9 38 9M21 129h358m-315 7h73m7 0h156m7 0h24m-222 6h171m-97 6h38"/>
  </g>
  <g id="scene-klingon">
    <circle cx="146" cy="32" r="16" fill="var(--paper)"/>
    <path d="M131 37q25 2 26-16-6-6-14-5-15 4-12 21Z" fill="url(#hatch)"/>
    <path d="m190 27 1-5 1 5 4 1-4 1-1 5-1-5-4-1ZM105 53h6m-3-3v6m187 0h6m-3-3v6M274 21v5m-3-2h6"/>
    <path fill="currentColor" d="m118 90 43-27 34 1 28-20 14 1-15 19 34 8 28 20-62-12-19 17-14-2 8-16-42 1Z"/>
    <path d="m149 75 49-6 22-16m-20 20 51 3-27-7m-51 5h18" stroke="var(--paper)"/>
    <path fill="#b85a38" d="m141 78 28-4-15 6-24 3Zm75-8 16 3-28 1Z"/>
    <path d="m86 128 31-21 16 8 32-14 55 27m9-1 48-21 16 8 12-4 28 18" fill="var(--paper)"/>
    <path d="m86 128 31-21-10 13 7-2-6 10m28 0 29-27-8 12 8-3-13 18m90 0 35-22-13 16 6-2-7 8" fill="url(#hatch)"/>
  </g>
`;
