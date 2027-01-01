# Dance tracker

Takes a video of one person and writes the points of a figure of light.

```bash
python3.12 -m venv ~/dance-env && ~/dance-env/bin/pip install mediapipe opencv-python-headless
curl -o ~/dance-env/pose.task https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/latest/pose_landmarker_heavy.task
~/dance-env/bin/python track.py VIDEO OUT_DIR --model ~/dance-env/pose.task --end 31 --still-at 14.2
```

Keep the environment, the model, the video and everything made with `--check`
outside this repository. Git ignores whatever else is put in this directory.
`--check DIR` writes contact sheets that show the video next to the points, to
look for frames where the outline broke up.

## Who did what

The person in the video danced. A model found their outline and their joints:
Google's MediaPipe Pose Landmarker, which is free and open. Code placed the
points inside the outline, carried them from frame to frame, and draws them.
No movement is added here. What a page does with the points is up to the page.

The site draws them as the backdrop of the periodic table on its home page
(`apps/shell/components/dance-backdrop.tsx`). The look it gives them comes from an art piece, "White Figure / Code
View" (HTK-1/64) by terneinchernaja, https://www.instagram.com/reel/DhksokquSJ3/.
Only the idea and the feel: no code, no frame and no number was copied.

## What it does

1. Finds the outline and twelve joints in every frame, shoulders to ankles. The
   model knows people the right way up, so a frame where the hips are not well
   below the shoulders is read a second time turned over. A frame where nobody
   is found borrows from its neighbours.
2. Throws out pieces of the outline that hold no joint, and anything that looks
   the same as the empty background behind the person.
3. Holds the camera still by matching the background of every frame to the first,
   then follows the hips slowly sideways so the figure stays in the middle.
4. Spreads the points over the whole body, closer together at its edge and at
   folds in the clothes. Optical flow carries each one along.
5. Places some points anew, about 6 in 100 at each step, for two reasons. A point
   that has left the body goes back on it: about 15 in 100 of these moves. Where
   points have crowded together, some go to where they are thin: the other 85.

The landmarks the model gives for the face are used for one thing: to know where
the head is, so that no detail is drawn there. None of them is written out.

It wants one person, whole body in the picture, a background that stays put, and
clothes that stand out from it.

A shine on the floor can fool it. Where a shoe mirrors in a polished floor, the
model may count the reflection as part of the foot for a few frames.

## What it writes

One file, `points.bin`, gzipped. Positions are in units: the picture is 1000
units high, y runs down from its top, and x is measured from its middle.

Unpacked, it starts with one line of JSON that ends in a newline:

- `fps`, `frames`, `points`: recorded frames a second, how many there are, and
  how many points each has.
- `half`: how far the figure reaches from the middle, in units.
- `still`: the frame to show when nothing moves.

After that come whole numbers, one for x and one for y of every point sent:

- **Which points.** The first and the last frame send all of them. In between,
  even frames send the even points and odd frames the odd ones, in order. In the
  frame it is not sent, a point is halfway between its two places.
- **The order.** Frame by frame, all the x of a frame and then all its y.
- **Steps.** A place is counted in steps of 2 units: x = (step - 512) * 2 and
  y = (step - 100) * 2.
- **Differences.** What is stored is how far the point moved since it was last
  sent, minus a guess. Before the first frame every point is at step 0, 0. The
  guess is the average move, rounded, of the points already read in this frame
  that were last sent from the same square of 32 by 32 steps. If there is none
  yet, the guess before it is used, and each frame starts from a guess of 0, 0.
- **Two bytes each.** A difference d is stored as 2d, or as -2d - 1 when it is
  below zero. The low bytes of all the numbers come first, then all the high ones.

Last comes one bit for each point sent, in the same order and lowest bit first:
1 if the point was placed anew in that frame. It did not travel to its new place,
so a reader should let it jump, and it is left out of the average above. In the
frame before, it was still at its old place, moving with the points around it.

Options: `--start` and `--end` in seconds of the video, `--still-at` in seconds
from the start of the cut, `--points` (3200) and `--fps` (12).
