<div align="center">

# 🧠 UAC // CORTEX-93 (`LNI`)

**A retro DOOM-inspired 3D Local Neural Interface and RAG workspace powered by local Ollama models.**

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white)
![Three.js](https://img.shields.io/badge/3D_Force_Graph-000000?style=for-the-badge&logo=threedotjs&logoColor=white)
![Ollama](https://img.shields.io/badge/Ollama-Local_AI-ff9d00?style=for-the-badge)

*Drop in a codebase or Markdown folder, watch your files cluster in 3D semantic space, and see exactly which neurons fire into the AI's context window as it answers.*

</div>

---

## ✨ Features

- **Low-Poly 3D Neural Graph:** Chunks and embeds local files into interactive 3D space using `3d-force-graph`, linking semantically related concepts via cosine similarity and sequential chunks from the same file.
- **Live Context Recall Visualization:** Asking a question embeds your prompt, lights up the top-K matching chunks in toxic green, and fires animated particle streams into the central **UAC Cortex Core** while the response streams.
- **Interactive Memory Control:** Click any 3D node to fly the camera to it, inspect its raw source text, **Lock in Mem** (pin in gold so it is always included), or **Purge Node** (mute it from the AI's memory).
- **Real-Time Context Fuel Gauge (`MEM AMMO`):** Tracks estimated token usage against your `8K` or `16K` context window, broken down by System Prompt, Locked Nodes, Active Recall, and Chat History.
- **Retro 1993 CRT Terminal UI:** Features beveled steel HUD panels, CRT scanlines, a reactive pixel-art status indicator, and a **draggable splitter bar** (double-click to toggle wide view, saved automatically in `localStorage`).
- **100% Local & Private:** Runs entirely in your browser against your local Ollama API with zero cloud keys or telemetry.

---

## 🛠️ Tech Stack

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Frontend** | TypeScript + Vite | Strictly typed UI, file ingestion, and hot-reload dev server |
| **3D Engine** | `3d-force-graph` (Three.js / WebGL) | Low-poly force-directed 3D neural graph & directional particles |
| **Embeddings** | Ollama (`nomic-embed-text`) | Local vector generation via `/api/embed` + client-side cosine similarity |
| **Chat / Code LLM** | Ollama (`qwen2.5-coder:7b`) | Streaming NDJSON responses via `/api/chat` |

---

## 📋 Prerequisites

1. **Node.js** (v18 or newer)
2. **[Ollama](https://ollama.com/download)** installed and running locally on `http://localhost:11434`
3. **Pull the required models:**
   ```bash
   ollama pull qwen2.5-coder:7b
   ollama pull nomic-embed-text
   ```
4. **Enable Browser CORS (and optional VRAM optimizations on Windows):**
   Quit Ollama from the system tray, run the commands below in PowerShell, then relaunch Ollama:
   ```powershell
   setx OLLAMA_ORIGINS "*"
   setx OLLAMA_FLASH_ATTENTION 1
   setx OLLAMA_KV_CACHE_TYPE q8_0
   ```
   > **Note:** `OLLAMA_FLASH_ATTENTION` and `OLLAMA_KV_CACHE_TYPE=q8_0` compress the KV cache so `16K` context fits comfortably on 8 GB GPUs.

---

## 🚀 Getting Started

1. **Clone the repository**
   ```bash
   git clone [https://github.com/boshuua/LNI.git](https://github.com/boshuua/LNI.git)
   cd LNI
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Start the development server**
   ```bash
   npm run dev
   ```

4. **Open the app**
   Navigate to **[http://localhost:5173](http://localhost:5173)** in your browser.

---

## 🎮 Usage Guide

| Control | Action |
| :--- | :--- |
| **`LOAD WAD`** | Spawns a built-in 8-file demo codebase so you can test the 3D graph immediately |
| **`+ FOLDER` / `+ FILES`** | Embeds your own project or Markdown vault (automatically skips `node_modules`, `.git`, build folders, lockfiles, and binaries) |
| **Left-Drag / Scroll** | Orbit and zoom around the 3D neural matrix (`RECENTER` resets the camera) |
| **Click a Node** | Opens the Node Inspector to read code, **Lock in Mem** (gold), or **Purge Node** (dimmed/ignored) |
| **`SYNAPSE LINK` Slider** | Adjusts the cosine similarity threshold (`0.35` – `0.85`) for drawing edges between related neurons |
| **`TARGET LOCKS` Slider** | Controls how many top-K chunks are pulled into context per query |
| **Center Steel Divider** | Drag left/right to resize the chat terminal, or **double-click** to snap between compact and wide view |

---

## 📁 Project Structure

```text
LNI/
├── index.html          # Retro HUD layout, SVG cyber-skull, and Vite entry point
├── package.json        # Dependencies and Vite scripts
├── tsconfig.json       # TypeScript compiler configuration
└── src/
    ├── main.ts         # 3D force graph, RAG recall loop, fuel gauge, and resizable panes
    ├── ollama.ts       # /api/embed, streaming /api/chat, text chunker, and cosine similarity
    ├── types.ts        # Discriminated union types for nodes, links, and Ollama payloads
    └── style.css       # DOOM-inspired beveled HUD styling and CRT scanline overlay
```

---

## 🗺️ Roadmap Ideas

- [ ] Export / import pre-computed `.brain.json` snapshots for instant repo reloads
- [ ] Obsidian `[[wikilink]]` parsing alongside semantic cosine synapses
- [ ] Web Audio API retro synth bleeps for node selection and token streaming
- [ ] Floating 3D text sprites (`three-spritetext`) for active neurons

---

## 📄 License

This project is licensed under the [MIT License](LICENSE).
