import { haffiDomain } from "@haffi/shared";
import { collections, languages } from "./languages";

const book = '<path d="M12 7Q8 4 2 5v14q5-1 10 2 5-3 10-2V5q-6-1-10 2v14M5 2q4 0 7 3 3-3 7-3"/>';
const icon = (path: string) => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;

// A small woodcut above the greeting, with a different silhouette for each language.
const landscape = `<svg class="landscape" aria-hidden="true" viewBox="0 0 400 164" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">
  <defs>
    <pattern id="hatch" width="4" height="4" patternUnits="userSpaceOnUse"><path d="M0 4 4 0" stroke-width=".8"/></pattern>
    <g id="pine" fill="currentColor"><path d="M0 1v-38m0 0-5 14 4-2-7 12 6-2-9 12Q0-7 11-3L2-15l6 2-7-12 4 2Z"/></g>
    <g id="column" fill="var(--paper)"><path d="M-6 0H6L4 5l1 34h2v3H-7v-3h2l1-34Z"/><path d="M-2 6v32M1 6v32M3 6v32m-7-33h8m-9 34H5"/></g>
  </defs>
  <circle cx="212" cy="71" r="57" fill="var(--sun)" stroke="none"/>
  <path d="M60 71h55m-23-6h51m-15 6h25m93-23h51m-37-5h21m-1 11h36M38 99h25m244-18h45m-32 6h14"/>
  <path class="birds" d="M122 38q8-1 11 5 1-7 10-9m-2 14q6-1 9 4 1-5 8-7m-53 5q5 0 7 3 1-4 5-5"/>
  <path fill="var(--paper)" d="m19 127 56-29 10 3 38-22 21 8 24-14 44 31 33-20 20 8 29-23 47 37 27 6 18 15"/>
  <path fill="url(#hatch)" d="m24 126 51-28-7 9 17-6 38-22-21 25 14-5-28 26m28-3 52-49-14 23 12-4-20 26m85-5 63-44-14 20 9-4-32 31m65-21 19 11 26 6 13 12-40-13Z"/>
  <path d="m115 93 8-14 23 20m-13-13 15 10m151-16 15 15-9-4 19 15M42 129h319"/>
  <g data-scene="norse">
    <path fill="var(--paper)" d="M191 107V27h3v80m-1-78 29 6-29 4Z"/>
    <path fill="#b85a38" d="M151 43q20 31 0 59 46-11 85 0 22-30 2-59Z"/>
    <path fill="var(--paper)" d="M164 43q20 30 1 56l12-1q18-27 0-55Zm26 0q18 27 1 54h13q16-26-1-54Zm26 0q17 27 1 56l12 2q19-28 0-58Z"/>
    <path d="m149 42 92 1m-87 1-22 72 19-14m88-58 21 64-26-7"/>
    <path fill="currentColor" d="M118 100q7 20 76 15t70-23q-2-8-7-5l3 3-8 2q-1-10 10-9 13 2 4 20-6 16-28 25h-78q-26-1-42-28Z"/>
    <path d="M138 116q55 16 114-3" stroke="var(--paper)"/>
    ${Array.from({ length: 7 }, (_, i) => `<circle cx="${158 + i * 12}" cy="118" r="5" fill="var(--paper)"/><circle cx="${158 + i * 12}" cy="118" r="1"/>`).join("")}
  </g>
  <g data-scene="latin">
    <path fill="currentColor" d="M145 77h110v46H145z"/>
    ${[150,170,190,210,230,250].map(x => `<use href="#column" x="${x}" y="77"/>`).join("")}
    <path fill="var(--paper)" d="M134 69 200 37l66 32h-5v8H139v-8Zm0 0h132m-116-4 50-23 50 23Zm-10 54h120v5H140zm4 0v-4h112v4"/>
    <path d="M140 73h119M179 61l21-12 21 12" stroke-width="3"/>
  </g>
  <g data-scene="farsi" fill="var(--paper)">
    <path d="M155 102q-10-30 13-43 23-12 32-31 9 19 32 31 23 13 13 43Z"/>
    <path d="M200 19v81m0-71q-10 25-27 38-9 12-4 31m31-69q10 25 27 38 9 12 4 31M200 29q-28 42-13 70m13-70q28 42 13 70"/>
    <path d="M140 128V97h120v31Zm25 0V85h70v43Zm-39 0 3-62-4-5h15l-4 5 3 62m122 0 3-62-4-5h15l-4 5 3 62M127 61l5-19 6 19m124 0 5-19 6 19"/>
    <path fill="url(#hatch)" d="M177 128v-12q0-13 23-24 23 11 23 24v12Zm-31 0v-15l7-9 7 9v15m80 0v-15l7-9 7 9v15"/>
  </g>
  <g data-scene="dothraki">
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
  <g data-scene="quenya" fill="var(--paper)">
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
  <g data-scene="klingon">
    <circle cx="146" cy="32" r="16" fill="var(--paper)"/>
    <path d="M131 37q25 2 26-16-6-6-14-5-15 4-12 21Z" fill="url(#hatch)"/>
    <path d="m190 27 1-5 1 5 4 1-4 1-1 5-1-5-4-1ZM105 53h6m-3-3v6m187 0h6m-3-3v6M274 21v5m-3-2h6"/>
    <path fill="currentColor" d="m118 90 43-27 34 1 28-20 14 1-15 19 34 8 28 20-62-12-19 17-14-2 8-16-42 1Z"/>
    <path d="m149 75 49-6 22-16m-20 20 51 3-27-7m-51 5h18" stroke="var(--paper)"/>
    <path fill="#b85a38" d="m141 78 28-4-15 6-24 3Zm75-8 16 3-28 1Z"/>
    <path d="m86 128 31-21 16 8 32-14 55 27m9-1 48-21 16 8 12-4 28 18" fill="var(--paper)"/>
    <path d="m86 128 31-21-10 13 7-2-6 10m28 0 29-27-8 12 8-3-13 18m90 0 35-22-13 16 6-2-7 8" fill="url(#hatch)"/>
  </g>
  <g class="pines"><use href="#pine" x="68" y="129"/><use href="#pine" transform="translate(86 129) scale(1.45)"/><use href="#pine" x="102" y="129"/><use href="#pine" x="304" y="129"/><use href="#pine" transform="translate(320 129) scale(1.4)"/><use href="#pine" x="335" y="129"/></g>
  <path d="M19 129h364M51 135h85m17 0h101m16 0h65M90 141h78m40 0h86m-160 6h92m-56 6h35m40-6h12"/>
</svg>`;

const closeIcon = icon('<path d="m6 6 12 12M6 18 18 6"/>');
const tick = icon('<path d="m4 12 5 5L20 6"/>');
const choices = [
  ["cloud", "Cloud", "Choose a voice for the language you’re learning. Cloudflare generates the audio.", '<path d="M6 19a5 5 0 1 1 .7-10A6.5 6.5 0 0 1 19 10a4.5 4.5 0 0 1-1 9Z"/>'],
  ["device", "Device", "Lingua Neural on your device. Downloads up to 75 MB.", '<rect x="5" y="2" width="14" height="20" rx="3"/><path d="M11 18h2"/>'],
  ["basic", "Basic", "Fast local speech with simpler pronunciation rules.", '<path d="M3 10v4m4.5-8v12M12 3v18m4.5-14v10M21 10v4"/>'],
] as const;

const groups = Object.entries(collections);

const historyPanel = `
<dialog id="history" aria-labelledby="history-title">
  <div class="flex items-center justify-between">
    <h2 id="history-title">Lesson history</h2>
    <button class="dismiss" id="hide-history" aria-label="Hide history">${closeIcon}</button>
  </div>
  <label class="search-box flex items-center gap-2">
    ${icon('<circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/>')}
    <input id="search" type="search" aria-label="Search lesson titles" placeholder="Search lessons">
  </label>
  <div id="filters" role="group" aria-label="Filter lesson history" class="flex">
    <button data-filter="all" aria-pressed="true">All</button>
    ${Object.entries(languages).map(([key, subject])=>`<button data-filter="${key}" aria-pressed="false">${subject.name}</button>`).join("")}
  </div>
  <p class="resume-hint">Select a lesson to continue.</p>
  <div id="entries" aria-label="Saved lessons"></div>
  <div id="history-hint" role="status"></div>
  <p class="storage-hint flex items-center gap-2">${icon('<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18M7 6.5h1"/>')}History is tied to this browser.</p>
</dialog>
<template id="entry">
  <div class="entry">
    <button class="resume">
      <span class="meta flex items-center gap-2"><span></span><time></time></span>
      <span class="entry-title" dir="auto"></span>
    </button>
    <button class="remove" title="Delete lesson">${icon('<path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/>')}</button>
  </div>
</template>`;

const dialogs = `
<dialog class="sheet" id="speaker-picker" aria-labelledby="speaker-title" aria-describedby="speaker-hint">
  <button class="dismiss" aria-label="Close">${closeIcon}</button>
  <h2 id="speaker-title"></h2>
  <p id="speaker-hint"></p>
  <template id="speaker-row">
    <div class="speaker-row">
      <button class="sample">${icon('<path d="M7 5v14l11-7Z" fill="currentColor"/>')}</button>
      <button class="option"><span><b></b><small></small></span>${tick}</button>
    </div>
  </template>
  <div class="speakers"></div>
  <div id="sample-status" role="status">Tap play to listen. Tap a name to choose.</div>
</dialog>
<dialog class="sheet" id="new-lesson" aria-labelledby="new-title" aria-describedby="new-hint">
  <button class="dismiss" aria-label="Close">${closeIcon}</button>
  <h2 id="new-title">New lesson</h2>
  <p id="new-hint">Pick a language to start fresh. Your previous lessons stay in history.</p>
  ${groups.map(([label, group]) => `
    <h3 class="collection-title">${label}</h3>
    ${Object.entries(group).map(([key,{name,seal,hint}])=>`<button class="subject option" data-subject="${key}">
    <span class="seal" aria-hidden="true">${seal}</span>
    <span>${name}<small>${hint}</small></span>
    ${icon('<path d="M5 12h14m-6-6 6 6-6 6"/>')}
  </button>`).join("")}`).join("")}
</dialog>
<dialog class="sheet" id="delete-lesson" aria-labelledby="delete-title" aria-describedby="delete-note">
  <button class="dismiss" aria-label="Close">${closeIcon}</button>
  <h2 id="delete-title">Delete lesson?</h2>
  <p id="delete-note">This permanently removes <strong id="deleting" dir="auto"></strong> and all its messages.</p>
  <div class="flex gap-2 justify-end"><button id="keep">Cancel</button><button id="delete">Delete lesson</button></div>
</dialog>`;

const voiceButton = (id: string) => `
<button id="${id}" class="voice-button flex items-center gap-1" aria-haspopup="dialog" aria-controls="speaker-picker">
  ${icon('<path stroke-width="2.4" d="M3 10v4m4.5-8v12M12 3v18m4.5-14v10M21 10v4"/>')}
  <span></span>${icon('<path d="m6 10 6 6 6-6"/>')}
</button>`;

const playerPicker = `
<div id="player-picker">
  <span>Playback mode</span>
  <button id="mode" aria-expanded="false" aria-controls="engines" class="flex items-center gap-1">
    <span class="flex items-center gap-1"></span>${icon('<path d="m6 10 6 6 6-6"/>')}
  </button>
  <div id="engines" role="group" aria-label="Playback mode" hidden>
    ${choices.map(([key,label,hint,path])=>`<button class="option" data-engine="${key}" aria-pressed="false">
      ${icon(path)}<span>${label}<small>${hint}</small></span>${tick}
    </button>`).join("")}
  </div>
</div>`;

export const page = `<!doctype html>
<html lang="en" data-language="norse">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, interactive-widget=resizes-content">
<title>Lingua · ${haffiDomain}</title>
<link rel="icon" type="image/svg+xml" href="/icon.svg">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="stylesheet" href="/style.css">
<script type="module" blocking="render" src="/chat.js"></script>
</head>
<body>
<header>
  <div class="flex items-center gap-2">
    <button id="toggle-history" aria-label="Show history" title="Show history" aria-expanded="false" aria-controls="history">${icon('<rect x="2.5" y="4" width="19" height="16" rx="3"/><path d="M9 4v16"/>')}</button>
    <span class="brand">Lingua</span>
  </div>
  <div id="languages">
    <div id="collections" role="group" aria-label="Language collection">
      ${groups.map(([label, group]) => `<button data-collection="${label}" value="${Object.keys(group)[0]}">${label}</button>`).join("")}
    </div>
    <button id="language-toggle" aria-controls="language-options" aria-expanded="false">
      <span></span>${icon('<path d="m6 10 6 6 6-6"/>')}
    </button>
    <nav id="language-options" aria-label="Lesson language" class="flex">
      ${groups.map(([label, group]) => `<div role="group" aria-label="${label}">
        <span class="collection-title">${label}</span>
        ${Object.entries(group).map(([key,language]) => `<button data-language="${key}">${language.name}${tick}</button>`).join("")}
      </div>`).join("")}
    </nav>
  </div>
  <div class="actions flex items-center">
    <button id="theme" aria-label="Switch to dark mode" title="Switch to dark mode">
      ${icon('<path d="M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z"/>')}
      ${icon('<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>')}
    </button>
    <button id="reset" title="New lesson" aria-label="New lesson" aria-haspopup="dialog" class="flex items-center gap-2">${icon('<path d="M12 5v14M5 12h14"/>')}<span>New lesson</span></button>
  </div>
</header>
<div id="workspace">
${historyPanel}
<main class="flex flex-col">
  <section id="thread" aria-label="Lesson" tabindex="0">
    <div id="welcome" class="text-center">
      ${landscape}
      <h1 id="greeting" dir="auto"></h1>
      <div id="meaning"></div>
      <button id="listen" class="listen">Listen</button>
      <p id="intro"></p>
      <div id="ideas" class="flex justify-center flex-wrap gap-2">
        <button>${icon('<path d="M20 12a8 8 0 0 1-11 7l-6 2 2-6a8 8 0 1 1 15-3Z"/>')} <span id="conversation-starter"></span></button>
        <button>${icon(book)} <span id="reading"></span></button>
        <button>${icon('<path d="m12 2 2 7 7 3-7 2-2 8-2-8-7-2 7-3Zm8 0v5m-2-3h4"/>')} Quiz me</button>
      </div>
    </div>
    <div id="messages" role="log" aria-live="polite"></div>
  </section>
  <section id="composer">
    <div id="reader" role="group" aria-label="Read aloud controls" hidden>
      <span id="reader-status" role="status"></span>
      <button id="pause" type="button" aria-label="Pause" title="Pause">
        ${icon('<path d="M8 5v14M16 5v14" stroke-width="4"/>')}
        ${icon('<path d="M6 4l13 8-13 8Z" fill="currentColor"/>')}
      </button>
      <button id="stop" type="button" aria-label="Stop" title="Stop">${icon('<rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor"/>')}</button>
    </div>
    <p id="status" role="status"></p>
    <form>
      <div id="typing">
        <div class="compose-row">
          <button type="button" id="settings" aria-controls="playback" aria-expanded="false" aria-label="Voice and playback settings" title="Voice and playback settings">
            ${icon('<path d="M3 7h3m4 0h11M3 17h11m4 0h3"/><circle cx="8" cy="7" r="2.5"/><circle cx="16" cy="17" r="2.5"/>')}
          </button>
          <textarea dir="auto" aria-label="Message your tutor" id="text" rows="1" maxlength="2000" required></textarea>
          <button type="button" class="listen" id="preview" title="Hear your text or selection" aria-label="Hear your text or selection"></button>
          <button type="button" id="mic" aria-label="Record a message" title="Record a message">${icon('<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3"/>')}</button>
          <button type="button" id="call" class="flex items-center gap-2" aria-label="Call Lingua" title="Start a live voice lesson">${icon('<path stroke-width="2.4" d="M3 10v4m4.5-8v12M12 3v18m4.5-14v10M21 10v4"/>')}<span>Call<span> Lingua</span></span></button>
          <button id="send" aria-label="Send message">${icon('<path d="M12 20V4M5 11l7-7 7 7"/>')}</button>
        </div>
        <div id="letters" role="group" aria-label="Special characters"></div>
      </div>
      <div id="recording" hidden>
        <div class="flex items-center gap-2">
          <button type="button" id="cancel" aria-label="Cancel recording">${icon('<path d="m6 6 12 12M6 18 18 6"/>')}</button>
          <canvas id="wave" aria-hidden="true"></canvas>
          <span id="record-state" role="status"></span><time id="duration"></time>
          <select id="spoken" aria-label="Transcription language"></select>
          <button type="button" id="send-voice" aria-label="Send voice message" title="Send voice message">${icon('<path d="M12 20V4M5 11l7-7 7 7"/>')}</button>
        </div>
      </div>
    </form>
    <footer id="playback" aria-label="Voice and playback settings" hidden>
      <div><span>English voice</span>${voiceButton("speaker")}</div>
      <div id="example-picker"><span id="voice-label"></span>${voiceButton("example-voice")}</div>
      <div><span id="speed-label"></span><button type="button" id="speed" aria-pressed="false">Normal</button></div>
      ${playerPicker}
      <div><a id="voice-settings" href="/settings/voices">Voice settings &amp; models →</a></div>
      <a href="/speech/credits.txt" id="voice" target="_blank" rel="noopener" title="About these voices"></a>
    </footer>
  </section>
</main>
</div>
${dialogs}
<section id="conversation" hidden aria-label="Call Lingua">
  <div class="call-title">
    <span>Lingua <i>·</i> <span id="subject"></span></span>
    <time id="remaining" aria-label="Time remaining">5:00</time>
    <button id="call-cc" aria-label="Captions" title="Toggle captions" aria-pressed="true" aria-controls="captions">${icon('<rect x="1" y="4" width="22" height="16" rx="4"/><path d="M10 10a2.5 2.5 0 1 0 0 4m9-4a2.5 2.5 0 1 0 0 4"/>')}</button>
  </div>
  <div class="call-stage">
    <div id="orb" aria-hidden="true"></div>
    <div id="call-state" role="status"></div>
    <div id="call-copy">
      <div id="captions" aria-live="polite" aria-atomic="true">
        <p id="reply" dir="auto"></p>
        <p id="call-reading" dir="auto"></p>
      </div>
      <button id="call-replay" hidden>${icon('<path d="M3 10a9 9 0 1 1 2 8M3 4v6h6"/><path d="m10 9 5 3-5 3Z"/>')} Replay</button>
    </div>
  </div>
  <div class="flex justify-center gap-4">
    <button id="mute" aria-pressed="false">${icon('<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3"/>')}<span>Mute</span></button>
    <button id="hangup">${icon('<path d="M2 14q10-11 20 0l-3 4-4-2v-3a12 12 0 0 0-6 0v3l-4 2Z"/>')}End call</button>
  </div>
  <small>Try a phrase · Interrupt anytime</small>
</section>
</body></html>`;
