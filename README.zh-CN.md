# ChatGPT Navigator + Side Chat

[English](README.md)

为 Chrome 和 Edge 提供 ChatGPT 对话侧栏。你可以在大纲中搜索并跳转到长对话里的消息，也可以用 Side Chat 单独追问。

## 安装

1. 解压发布包。
2. 在 Chrome 打开 `chrome://extensions/`，或在 Edge 打开 `edge://extensions/`，开启**开发者模式**。
3. 点击**加载已解压的扩展程序**，选择包含 `manifest.json` 的 `chatgpt-navigator-sidechat` 文件夹。
4. 打开或刷新 ChatGPT。点击扩展图标或按 **Alt+Shift+O**，可以展开或收起侧栏。

升级时，将新版文件覆盖到浏览器当前加载的目录，在扩展管理页重新加载扩展，再刷新 ChatGPT。原地更新可保留已保存的设置和聊天记录。

## 大纲（Outline）

在 **Outline** 中搜索，点击条目即可跳转到对应消息。通过 **User prompts** 或 **Prompt + answer** 切换显示范围。如果条目缺失，可以点击刷新按钮重新加载大纲。

## 侧边聊天（Side Chat）

1. 打开 **Settings**，填写 API 密钥及服务商支持的模型 ID，然后点击 **Save**。默认 API 地址为 `https://api.openai.com/v1/responses`。使用兼容 Responses API 的自定义服务时，填写该服务的地址，并点击 **Authorize custom host**。
2. 选择最近 12 条消息、整个主对话或不附带主对话。也可以在主聊天中选中文本，点击 **Add to Side Chat** 添加引用。即使选择不附带主对话，已添加的引用仍会随请求发送。
3. 按 **Enter** 发送，按 **Shift+Enter** 换行。回复支持 Markdown 和 LaTeX 公式。

当前线程已有消息时，点击 **New side-chat thread** 可以新建线程。通过历史下拉菜单可以切换回旧线程。Side Chat 的聊天记录按主对话分别保存。

## 数据与 API

设置、API 密钥、侧边聊天记录、引用和大纲缓存保存在当前浏览器配置文件的本地扩展存储中。发送 Side Chat 消息时，密钥和请求内容会发往配置的 API 服务。请求内容包含新消息、近期侧边聊天记录，以及所选的主对话上下文或引用。OpenAI API 的访问权限和计费与 ChatGPT 订阅独立。

## 许可证

本项目的自有文件采用 [PolyForm Noncommercial License 1.0.0](LICENSE)。商用须另行取得权利人的授权。

随包分发的 KaTeX 组件适用其 [MIT 许可证](vendor/katex/LICENSE)。
