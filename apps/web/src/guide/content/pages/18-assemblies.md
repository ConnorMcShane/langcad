---
order: 18
---
# Parts that go together

A model can hold several parts that fit and move. Ask the assistant for one, such as "a box with a lid on a hinge", or write it in the program.

**Moving the parts**

- Drag a part that can move with the left mouse button. It goes along its slide or turns on its hinge, and takes along what is fixed to it. A drag on any other part turns the view.
- The bar at the foot of the view has a slider and a play button for each joint. **Reset** puts all parts back as they are drawn.
- Moving a part changes only the picture. The model stays as it is.

**Seeing how it is made**

- **Take apart** draws the parts away from each other, each the way it comes out. Drag a part then to put it somewhere else: it goes along one direction at a time, and takes along what sits on it. The place is saved with the model and used in the guide. **Automatic** forgets the places you gave.
- **Parts** lists what to make and what to buy, with the weights that are known.
- **Guide** shows what to buy, what to make and how to put it together, one picture for each step. It is on the tool bar too.
- **Drawing**, on the part bar under More, gives a sheet with sizes and angles for each part. **Add a size** and **Add a note** put your own on it with a few clicks. Drag them to move them. They are saved with the model. When the part changes so that a size no longer fits, it turns red instead of showing a wrong number.

**Parts to buy, and parts of your own**

- **Insert**, on the part bar, puts in screws, nuts, bearings, motors and parts from the library. Click the hole or the face where the part goes. A panel gets the openings that the part needs, and a board gets posts.
- To add a part of your own, such as a lamp holder, draw it alone in a new project. You can also attach a photo to a message for the assistant and write the sizes that you measured. Check the result with a caliper in your hand.
- Then right-click the part in the list of parts and choose **Save to library**. Say how it sits, and click the face that it sits with. The app finds the opening and the screw holes, and you can change the opening.
- You find it under **Insert**, From the library, in every project in this browser, and the assistant finds it too. A project keeps its own copy of the shape, also in the file that you download. The library itself stays in this browser.

**Colour, material and weight**

- Right-click a part in the list of parts and choose **Colour and material**, or select it and open **Properties**. The colour is used in the view, in the guide and in 3MF and GLB files. Copies of a part look the same.
- With a material, the app works out the weight. A printed part is counted as solid, so with infill it is lighter. Parts from the library are not counted.

**Fits**

In the program, `tight`, `sliding` and `loose` are gaps for parts that go into each other: 0.1, 0.3 and 0.5 mm. A hole for a 6 mm rod that must turn is `6 mm + sliding`. Print a small test piece first: printers differ.

**Limits**

- One joint is checked for collisions at a time.
- The app does not know friction or strength.
