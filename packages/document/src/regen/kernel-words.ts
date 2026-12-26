// Plain words for every kernel failure a user can see. The kernel's own message is written for developers ("an edge has no
// second face"), so it never reaches the user: each reason has a sentence here, and any reason not listed gets the general
// sentence. The kernel's likely cause (already plain English) is kept alongside by the callers.

const WORDS: Readonly<Record<string, string>> = {
  INVALID_INPUT: 'A value is out of range for this step. Check its size, count or direction, then try again.',
  TOO_LARGE: 'A size or a position in this step is more than 1 km (1000000 mm), the most the app can build. Check the number and its unit.',
  DEGENERATE_GEOMETRY:
    'A part of the shape has no length or no area. Check that no two points coincide, and that the profile does not lie along the path.',
  SELF_INTERSECTING_PROFILE: 'The profile crosses itself. Redraw it so that its outline does not cross.',
  INVALID_PROFILE: 'The profile is not a closed shape the kernel can use. Close its outline, with no gaps.',
  UNSUPPORTED_OPERATION: 'The kernel cannot do this combination yet. Change one of the options.',
  SELF_INTERSECTING_PATH: 'The path crosses itself. A sweep needs a path that does not cross or fold back on itself.',
  BEND_TOO_TIGHT:
    'The path bends more tightly than the profile is wide, so the sweep would fold over itself. Use a gentler bend, a smaller profile, or a round corner where the path turns.',
  EDGES_NOT_CHAIN: 'The picked edges do not form one chain. Pick edges that join end to end, one run at a time.',
  PROFILE_OFF_PATH: 'The profile does not sit where the path starts. A sweep starts at an end of an open path, or at a vertex of a closed loop: put the profile there.',
  OVERLAPPING_PROFILES: 'Two profiles touch or overlap, so they cannot be one solid. Move them apart, or make them separate features.',
  SWEEP_FAILED: 'The sweep could not be built. Check that the profile sits on the start of the path and crosses it.',
  LOFT_FAILED: 'The loft could not be built. The sections may be too different in shape or position, or one may cross itself.',
  THREAD_FAILED: 'The thread could not be built.',
  CONSTRUCTION_FAILED: 'The shape could not be constructed from these values.',
  FILLET_FAILED: 'The fillet could not be made on these edges. Try a smaller radius, or fewer edges.',
  EDGE_IS_SEAM: 'One of these lines is not a corner: it is where a round face closes on itself. Take it out, and pick the rim at the end of the round face instead.',
  EDGE_IS_SMOOTH: 'One of these edges is already smooth: its two faces run into each other with no corner between them. Take it out, and pick an edge with a corner.',
  EDGE_RUNS_ON: 'One of these edges runs on into the next one with only a slight bend, and that one is not picked. Pick the next edge too, or the whole rim.',
  CHAMFER_FAILED: 'The chamfer could not be made on these edges. Try a smaller distance, or fewer edges.',
  // Both, not only the thickness: at an inside corner no thickness helps. The kernel's likely cause says which it is.
  SHELL_FAILED: 'The shell could not be made. Try another open face, or another thickness.',
  BOOLEAN_FAILED: 'The two bodies could not be combined. Check that they overlap, and that they do not only touch.',
  INVALID_RESULT: 'The result would not be a closed solid, so it was not kept.',
  TESSELLATION_FAILED: 'The shape could not be drawn. Try again, or simplify the shape.',
  IMPORT_FAILED: 'The file could not be read. Check that it is a valid STEP or STL file.',
  IMPORT_TOO_LARGE: 'The file is too large to import. Export a smaller file, or split the model into parts, and import it again.',
  EXPORT_FAILED: 'The file could not be written. Check the export options.',
  CANCELLED: 'The step was cancelled before it finished.',
  WORKER_CRASHED: 'The modelling worker stopped. The model is unchanged; try the step again.',
  UNKNOWN_TOKEN: 'A body this step needs is no longer available. Rebuild the model.',
  KERNEL_INTERNAL: 'The kernel failed inside a step. Try a slightly different size.',
  THICKEN_FAILED: 'The faces could not be thickened by this amount. Try a smaller thickness, fewer faces, or the other direction.',
  DRAFT_FAILED: 'The draft could not be made on these faces. Check that no face is parallel to the pull, and that the neutral plane crosses the faces.',
  SHEET_FAILED: 'The sheet could not be made from these curves. Check that the curves join end to end, with no curve of zero length.',
};

/** The sentence for any kernel failure without one of its own. */
export const GENERAL_KERNEL_WORDS = 'The kernel could not finish this step. Nothing changed. Check the sizes and the shapes, then try again.';

/** The plain sentence for a kernel reason. Unknown or missing reasons get the general sentence. */
export function plainReason(reason: unknown): string {
  return typeof reason === 'string' && Object.prototype.hasOwnProperty.call(WORDS, reason) ? WORDS[reason]! : GENERAL_KERNEL_WORDS;
}
