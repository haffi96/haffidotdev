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
    <circle cx="144" cy="40" r="13"/>
    <path d="M132 35q21 7 23-2a13 13 0 0 1-23 12Z" fill="url(#hatch)"/>
    <path d="M118 59h33m-24 4h8m124-22h22m5 0h6m-22-4h8M161 24h8m-4-4v8"/>
    <path d="M17 126q55-8 99-39l21 3 19-13 21 6 11-4 44 24 31-21 25-2q39 34 96 46Z"/>
    <path d="M54 126q52-26 62-39l-4 10 25-7-31 22 50-35-9 15 30-9-47 34m95-6 38-29-7 17 32-19-26 31" fill="url(#hatch)"/>
    <path d="M218 100l7-22 6-2 4-18 12-5 10 1 2 15 7 2 5 26Z" fill="#be6939"/>
    <path d="m231 76 4-18 8-3-3 27 7-21 1 27 11-19 3 19-42 12Z" fill="url(#hatch)"/>
    <path d="M35 129q59-4 122-29t144 4l65 25Z"/>
    <path d="M94 129q44-14 86-31t121 6q-71-8-117 25Z" fill="#d18a4b"/>
    <path d="M85 129q79-5 155-35 32-13 72 12l69 23Z"/>
    <path d="M182 129q54-11 86-40-7 10-5 14l22-11 52 37Z" fill="url(#hatch)"/>
    <path d="M23 129h354m-312 7h73m7 0h156m7 0h24m-222 6h171m-97 6h38"/>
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
