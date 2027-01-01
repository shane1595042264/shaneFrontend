# Dance tracker

Takes a video of one person and writes the points of a figure of light.

```bash
python3.12 -m venv ~/dance-env && ~/dance-env/bin/pip install mediapipe opencv-python-headless
curl -o ~/dance-env/pose.task https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/latest/pose_landmarker_heavy.task
~/dance-env/bin/python track.py VIDEO OUT_DIR --model ~/dance-env/pose.task --end 31 --still-at 14.2
```

Keep the environment, the model, the video and everything made with `--check`
outside this repository. `--check DIR` writes contact sheets that show the video
next to the points, to look for frames where the outline broke up.

## Who did what

The person in the video danced. A model found their outline and their joints:
Google's MediaPipe Pose Landmarker, which is free and open. Code placed the
points inside the outline, carried them from frame to frame, and draws them.
No movement is added here. What a page does with the points is up to the page.

The look the home page gives them comes from an art piece, "White Figure / Code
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
   folds in the clothes. Optical flow carries each one along. A point that leaves
   the body is placed anew, about 6 in 100 at each step.

The landmarks the model gives for the face are used for one thing: to know where
the head is, so that no detail is drawn there. None of them is written out.

It wants one person, whole body in the picture, a background that stays put, and
clothes that stand out from it.

## What it writes

Positions are in units: the picture is 1000 units high, and x is measured from
its middle.

- `joints.json`: frame rate, counts, the joints in units, where each joint was
  found in pixels of the video, and how far each frame was moved sideways.
- `points.bin`: the points, gzipped. `pack` in `track.py` says how, and
  `unpack` in `apps/shell/lib/dance-track.ts` reads it.
- `still.webp`: one moment, drawn from the points alone.

Options: `--start`, `--end` and `--still-at` in seconds, `--points` (3200) and
`--fps` (12).
