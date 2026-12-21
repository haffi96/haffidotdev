import { haffiDomain } from "@haffi/shared";
import { speakers } from "./voices";
import { languages } from "./languages";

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
  <path d="M122 38q8-1 11 5 1-7 10-9m-2 14q6-1 9 4 1-5 8-7m-53 5q5 0 7 3 1-4 5-5"/>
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
  <g><use href="#pine" x="68" y="129"/><use href="#pine" transform="translate(86 129) scale(1.45)"/><use href="#pine" x="102" y="129"/><use href="#pine" x="304" y="129"/><use href="#pine" transform="translate(320 129) scale(1.4)"/><use href="#pine" x="335" y="129"/></g>
  <path d="M19 129h364M51 135h85m17 0h101m16 0h65M90 141h78m40 0h86m-160 6h92m-56 6h35m40-6h12"/>
</svg>`;

const closeIcon = icon('<path d="m6 6 12 12M6 18 18 6"/>');
const tick = icon('<path d="m4 12 5 5L20 6"/>');
const choices = [
  ["cloud", "Cloud", "Neural pronunciation on Cloudflare. Sends the phrase for playback.", '<path d="M6 19a5 5 0 1 1 .7-10A6.5 6.5 0 0 1 19 10a4.5 4.5 0 0 1-1 9Z"/>'],
  ["device", "Device", "Same model as Cloud, on your device. Downloads up to 75 MB.", '<rect x="5" y="2" width="14" height="20" rx="3"/><path d="M11 18h2"/>'],
  ["basic", "Basic", "Fast local speech with simpler pronunciation rules.", '<path d="M3 10v4m4.5-8v12M12 3v18m4.5-14v10M21 10v4"/>'],
] as const;

const subjects = [
  ["norse", "Þ", "Old West Norse and sagas"],
  ["farsi", "س", "Everyday Persian and poetry"],
  ["latin", "Ā", "Classical Latin and Roman prose"],
] as const;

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
    ${subjects.map(([key])=>`<button data-filter="${key}" aria-pressed="false">${languages[key].name}</button>`).join("")}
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
  <h2 id="speaker-title">Scribe voice</h2>
  <p id="speaker-hint">Choose the English voice for Read aloud and calls. Language examples keep their own pronunciation.</p>
  <div class="speakers">
    ${Object.entries(speakers).map(([key, {name,hint}])=>`<div class="speaker-row">
      <button class="sample" data-sample="${key}" aria-label="Preview ${name}" title="Preview ${name}">${icon('<path d="M7 5v14l11-7Z" fill="currentColor"/>')}</button>
      <button class="option" data-speaker="${key}" aria-pressed="false">
        <span>${name}<small>${hint}</small></span>${tick}
      </button>
    </div>`).join("")}
  </div>
  <div id="sample-status" role="status">Tap play to preview a voice.</div>
</dialog>
<dialog class="sheet" id="new-lesson" aria-labelledby="new-title" aria-describedby="new-hint">
  <button class="dismiss" aria-label="Close">${closeIcon}</button>
  <h2 id="new-title">New lesson</h2>
  <p id="new-hint">Pick a language to start fresh. Your previous lessons stay in history.</p>
  ${subjects.map(([key,letter,hint])=>`<button class="subject option" data-subject="${key}">
    <span class="seal" aria-hidden="true">${letter}</span>
    <span>${languages[key].name}<small>${hint}</small></span>
    ${icon('<path d="M5 12h14m-6-6 6 6-6 6"/>')}
  </button>`).join("")}
</dialog>
<dialog class="sheet" id="delete-lesson" aria-labelledby="delete-title" aria-describedby="delete-note">
  <button class="dismiss" aria-label="Close">${closeIcon}</button>
  <h2 id="delete-title">Delete lesson?</h2>
  <p id="delete-note">This permanently removes <strong id="deleting" dir="auto"></strong> and all its messages.</p>
  <div class="flex gap-2 justify-end"><button id="keep">Cancel</button><button id="delete">Delete lesson</button></div>
</dialog>`;

const playerPicker = `
<div class="player-picker">
  <span>Pronunciation accuracy</span>
  <button id="mode" aria-expanded="false" aria-controls="engines" class="flex items-center gap-1">
    <span class="flex items-center gap-1"></span>${icon('<path d="m6 10 6 6 6-6"/>')}
  </button>
  <div id="engines" role="group" aria-label="Pronunciation accuracy" hidden>
    ${choices.map(([key,label,hint,path])=>`<button class="option" data-engine="${key}" aria-pressed="false">
      ${icon(path)}<span>${label}<small>${hint}</small></span>${tick}
    </button>`).join("")}
  </div>
</div>`;

export const page = `<!doctype html>
<html lang="en" data-language="norse">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, interactive-widget=resizes-content">
<title>Scribe · ${haffiDomain}</title>
<link rel="icon" href="data:,"><link rel="stylesheet" href="/style.css"><script type="module" blocking="render" src="/chat.js"></script>
</head>
<body>
<header>
  <div class="flex items-center gap-2">
    <button id="toggle-history" aria-label="Show history" title="Show history" aria-expanded="false" aria-controls="history">${icon('<rect x="2.5" y="4" width="19" height="16" rx="3"/><path d="M9 4v16"/>')}</button>
    <div class="brand flex items-center gap-2">${icon(book)} Scribe</div>
  </div>
  <div id="languages">
    <button id="language-toggle" aria-controls="language-options" aria-expanded="false">
      <span></span>${icon('<path d="m6 10 6 6 6-6"/>')}
    </button>
    <nav id="language-options" aria-label="Lesson language" class="flex">
      ${Object.entries(languages).map(([key,language]) => `<button data-language="${key}">${language.name}${tick}</button>`).join("")}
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
        <button>${icon('<path d="M20 12a8 8 0 0 1-11 7l-6 2 2-6a8 8 0 1 1 15-3Z"/>')} Say hello</button>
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
          <button type="button" id="call" class="flex items-center gap-2" aria-label="Call Scribe" title="Start a live voice lesson">${icon('<path stroke-width="2.4" d="M3 10v4m4.5-8v12M12 3v18m4.5-14v10M21 10v4"/>')}<span>Call<span> Scribe</span></span></button>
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
      <div><span>Scribe voice</span>
        <button id="speaker" class="flex items-center gap-1" aria-haspopup="dialog" aria-controls="speaker-picker">
          ${icon('<path stroke-width="2.4" d="M3 10v4m4.5-8v12M12 3v18m4.5-14v10M21 10v4"/>')}
          <span></span>${icon('<path d="m6 10 6 6 6-6"/>')}
        </button>
      </div>
      ${playerPicker}
      <div><span>Example speed</span><button type="button" id="speed" aria-label="Slow playback" aria-pressed="false">Normal</button></div>
      <a href="/speech/credits.txt" id="voice" target="_blank" rel="noopener" title="About these voices"></a>
    </footer>
  </section>
</main>
</div>
${dialogs}
<section id="conversation" hidden aria-label="Call Scribe">
  <div class="call-title">Scribe <span>·</span> <span id="subject"></span></div>
  <div id="orb" aria-hidden="true"></div>
  <div id="call-state" role="status"></div>
  <div id="captions" aria-live="polite"><p id="heard" dir="auto"></p><p id="reply" dir="auto"></p></div>
  <div class="flex justify-center gap-4">
    <button id="mute" aria-pressed="false">${icon('<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3"/>')}<span>Mute</span></button>
    <button id="hangup">${icon('<path d="M2 14q10-11 20 0l-3 4-4-2v-3a12 12 0 0 0-6 0v3l-4 2Z"/>')}End call</button>
  </div>
  <small>Speak in English · <time id="remaining">5:00</time> remaining</small>
</section>
</body></html>`;
