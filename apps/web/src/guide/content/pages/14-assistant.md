---
order: 14
---
# The assistant

The assistant is a chat panel on the right. Say what you want to make or change, with its sizes, or attach a drawing or a photo. It writes the part, builds it, looks at the result and corrects it. The result is a normal part with a feature history you can edit, and each reply is one undo step.

**Sizes you did not give**

Under the reply is a list of the sizes that were not in your message. Correct one and press Enter: the part is built again at once, without the assistant.

**From a photo or a drawing**

- Write one size that you know, such as the total width, when the picture has no sizes on it. A photo gives the shape, not how large it is.
- A PDF works too. The app turns its pages into pictures on this computer. From a PDF with more than four pages you choose the ones with the drawing.
- Click the picture in the conversation to lay it over the part. Turn and zoom the part behind it, and move the slider between part and picture to see where they differ.

Press Enter to send, Shift+Enter for a new line, and Escape to stop a reply.

**In its own window**

The button beside the Assistant tab opens the assistant in a window of its own. Move it to a second screen, and the 3D view gets the whole width. The conversation goes on as it was. Close the window, or choose **Bring it back here** in the side panel, and it is back in its place.

**Good requests**

- Give the sizes that matter, and say what the part is for: *A wall hook, 60 x 30 mm plate, two holes for M4 screws, arm 35 mm long.*
- Change one thing at a time: *Make the plate 8 mm thick.*
- Check the sizes in the Parameters panel. The assistant can be wrong.

**Choosing a model**

- **Local models** run on this computer. They are free and private, but they are slower and make more mistakes. Press **Start model** first. A local model uses a lot of memory.
- **Cloud models** are run by Anthropic (Claude) or OpenAI. They need your own API key, and each reply may be charged to your account.

The Benchmarks page, from the chart button in the top bar, shows how well each model did on the same set of parts.

**Using Claude Code with your Claude plan**

If you have Claude Code, it can work on the part that is open here. Open **Use Claude Code** in the assistant panel, turn it on, and run the command it shows once in a terminal. Then ask Claude Code for a part. You chat there, and the part appears here. Each change is one undo step.

**What leaves this computer**

- With a **local** model, nothing.
- With a **cloud** model, or **Claude Code**: your messages, the images you attach, and the text and pictures of the part when the assistant reads it. Earlier messages from another model are held back until you choose to include them.

**Keys for cloud models**

The assistant's server reads the key from the environment variable `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`, or from the macOS Keychain. The app never asks for a key and never shows it.

**If the assistant does not answer**

- *The assistant backend is not running*: open a terminal in the project folder, run `npm run dev:ai`, and press Try again.
- *The local model is not running*: press **Start model** in the assistant panel.
