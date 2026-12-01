# ChatGPT Navigator + Side Chat

[简体中文](README.zh-CN.md)

A Chrome and Edge extension for searching and navigating long ChatGPT conversations and asking follow-up questions in a separate Side Chat.

## Install

1. Extract the release ZIP.
2. Open `chrome://extensions/` in Chrome or `edge://extensions/` in Edge and enable **Developer mode**.
3. Click **Load unpacked** and select the `chatgpt-navigator-sidechat` folder containing `manifest.json`.
4. Open or refresh ChatGPT. Use the extension icon or **Alt+Shift+O** to toggle the sidebar.

To upgrade, copy the new release files into the folder the browser already loads. Click **Reload** on the extension and refresh ChatGPT. Upgrading in place preserves saved settings and chats.

## Outline

Search **Outline** and click an entry to jump to that message. Switch between **User prompts** and **Prompt + answer** to choose what the outline shows. Use the refresh button to reload the outline if entries are missing.

## Side Chat

1. Open **Settings**, enter your API key and a model ID supported by your provider, then click **Save**. The default **API URL / Base URL** is `https://api.openai.com/v1/responses`. For a compatible custom Responses API server, enter its URL and click **Authorize custom host**.
2. Choose **Recent 12 turns**, **Full conversation**, or **No main-chat context**. To attach a passage, select it in the main chat and click **Add to Side Chat**. Attached references are included even with **No main-chat context**.
3. Press **Enter** to send or **Shift+Enter** for a new line. Replies support Markdown and LaTeX.

When the current thread has messages, use **New side-chat thread** to start another. Use the history menu to reopen an earlier thread. Side Chat threads are saved per main conversation.

## Data and API access

Settings, the API key, Side Chat history, references, and the outline cache are stored locally in the current browser profile. Side Chat requests send the key and request content to the configured API server. Request content includes the new message, recent Side Chat history, and any main-chat context or references you selected. OpenAI API access and billing are separate from a ChatGPT subscription.

## License

The original project files are available under the [PolyForm Noncommercial License 1.0.0](LICENSE). Commercial use requires separate permission from the rights holder.

Bundled KaTeX materials are distributed under their [MIT license](vendor/katex/LICENSE).
