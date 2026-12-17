---
order: 14
---
# The assistant

The assistant is a chat panel on the right. You can ask it about CAD, design and modelling plans, and attach images. Press Enter to send, Shift+Enter for a new line, and Escape to stop a reply.

**What it can do today**

It answers questions and reads the text and images you send in the chat. **It cannot see or change your part yet.** It does not read your sketches, features or sizes, and it does not edit them. Give it the numbers you need in your message.

**Choosing a model**

The **Model** menu at the top of the assistant panel lists the choices:

- **Local models** run on this computer. The assistant server, which the app starts with `npm run dev:ai` from the project folder, starts the model when you press **Start model**. A local model uses a lot of memory. It needs the llama.cpp server and the model files that the server's configuration names.
- **Cloud models** are run by Anthropic (Claude) or OpenAI. Anthropic and OpenAI models have not yet been tested with live keys in this version.

**What leaves this computer**

- With a **local** model, nothing leaves this computer. The top bar says *Your design stays on this computer.*
- With a **cloud** model, the messages you send and the images you attach go to that company, as shown in the top bar. The part does not go with them: the assistant has no access to it.
- Earlier messages in the same chat are sent again with each new message, so they go to the company too. When you switch to a cloud model, the app holds back messages written under another model, and asks before it sends them. Include them to send them, or write a new message.

**Keys for cloud models**

The server reads the key when it needs it, from the environment variable `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`, or from the macOS Keychain. The key is never shown in the app.

**If the assistant does not answer**

- *The assistant backend is not running*: open a terminal in the project folder, run `npm run dev:ai`, and press Try again.
- *The local model is not running*: press **Start model** in the assistant panel.
