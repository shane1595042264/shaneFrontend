"""Turns a video of one person into a loop of points.

A model (MediaPipe Pose Landmarker, Google, Apache 2.0) finds the person's
outline and body joints. Optical flow carries each point along with the body
from frame to frame. Nothing of the picture itself is written out.

    python3.12 -m venv ~/dance-env && ~/dance-env/bin/pip install mediapipe opencv-python-headless
    curl -o ~/dance-env/pose.task https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/latest/pose_landmarker_heavy.task
    ~/dance-env/bin/python track.py VIDEO OUT_DIR --model ~/dance-env/pose.task --end 31 --still-at 14.2

README.md has the file format and what each step does.
"""
import argparse, gzip, json, os
import cv2
import numpy as np
import mediapipe as mp
from mediapipe.tasks.python import BaseOptions, vision

JOINTS = {
    "left shoulder": 11, "right shoulder": 12, "left elbow": 13, "right elbow": 14,
    "left wrist": 15, "right wrist": 16, "left hip": 23, "right hip": 24,
    "left knee": 25, "right knee": 26, "left ankle": 27, "right ankle": 28,
}
IDS = list(JOINTS.values())
WORK = 960  # height, in pixels, that the flow and the points are worked out at


def detector(model, mode):
    return vision.PoseLandmarker.create_from_options(vision.PoseLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=model), running_mode=mode,
        num_poses=1, output_segmentation_masks=True))


def read_pose(result, h, w):
    """(all 33 landmarks in pixels, mask 0..1), or None when nobody was found."""
    if not result.pose_landmarks or not result.segmentation_masks:
        return None
    marks = np.array([[p.x * w, p.y * h] for p in result.pose_landmarks[0]], np.float32)
    mask = np.squeeze(result.segmentation_masks[0].numpy_view()).astype(np.float32)
    return marks, cv2.resize(mask, (w, h))


def clean(mask, joints):
    """The body only: pieces that hold a joint. A patch of wall holds none."""
    solid = cv2.morphologyEx((mask > 0.5).astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    n, label, stats, _ = cv2.connectedComponentsWithStats(solid)
    if n < 2:
        return solid
    biggest = stats[1:, cv2.CC_STAT_AREA].max()
    near = cv2.dilate(solid, np.ones((9, 9), np.uint8))
    held = np.zeros(n, int)
    h, w = mask.shape
    for x, y in joints.astype(int):
        if 0 <= x < w and 0 <= y < h and near[y, x]:
            patch = label[max(0, y - 5):y + 6, max(0, x - 5):x + 6]
            for k in np.unique(patch[patch > 0]):
                held[k] += 1
    keep = [k for k in range(1, n) if stats[k, cv2.CC_STAT_AREA] == biggest
            or (held[k] and stats[k, cv2.CC_STAT_AREA] > 0.01 * biggest)]
    return np.isin(label, keep).astype(np.uint8)


def track_body(frames, model, fps):
    upright = detector(model, vision.RunningMode.VIDEO)
    single = detector(model, vision.RunningMode.IMAGE)
    poses, masks, missed = [], [], []
    for i, frame in enumerate(frames):
        h, w = frame.shape[:2]
        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        image = lambda a: mp.Image(image_format=mp.ImageFormat.SRGB, data=a)
        got = read_pose(upright.detect_for_video(image(rgb), int(i * 1000 / fps)), h, w)
        # The model knows people the right way up. When hips are not well below
        # shoulders, read the frame turned over as well and add what it finds.
        if got is None or got[0][[23, 24], 1].mean() < got[0][[11, 12], 1].mean() + 0.06 * h:
            turned = read_pose(single.detect(image(np.ascontiguousarray(rgb[::-1, ::-1]))), h, w)
            if turned is not None:
                marks = np.array([w, h], np.float32) - turned[0]
                mask = np.ascontiguousarray(turned[1][::-1, ::-1])
                inverted = marks[[23, 24], 1].mean() < marks[[11, 12], 1].mean()
                if got is None:
                    got = marks, mask
                else:
                    a, b = got[1] > 0.5, mask > 0.5
                    if (a & b).sum() > 0.6 * min(a.sum(), b.sum()):
                        got = (marks if inverted else got[0]), np.maximum(got[1], mask)
        if got is None:
            missed.append(i)
            poses.append(None); masks.append(None)
            continue
        poses.append(got[0]); masks.append(clean(got[1], got[0][11:]))
    for i in missed:  # a missed frame borrows its neighbours
        a = next(j for j in range(i - 1, -1, -1) if poses[j] is not None) if i else None
        b = next((j for j in range(i + 1, len(poses)) if j not in missed), None)
        a = b if a is None else a
        b = a if b is None else b
        t = 0.5 if a == b else (i - a) / (b - a)
        poses[i] = poses[a] * (1 - t) + poses[b] * t
        masks[i] = masks[a if t < 0.5 else b]
    return np.array(poses), masks, missed


def hold_camera(grays, masks):
    """One 2x3 matrix a frame that puts the background where frame 0 had it."""
    sift = cv2.SIFT_create(1500)
    away = lambda m: 255 - 255 * cv2.dilate(m, np.ones((25, 25), np.uint8))
    k0, d0 = sift.detectAndCompute(grays[0], away(masks[0]))
    out = []
    for g, m in zip(grays, masks):
        k, d = sift.detectAndCompute(g, away(m))
        good = [a for a, b in cv2.BFMatcher().knnMatch(d, d0, k=2) if a.distance < 0.7 * b.distance]
        M = None
        if len(good) >= 12:
            M, _ = cv2.estimateAffinePartial2D(
                np.float32([k[a.queryIdx].pt for a in good]), np.float32([k0[a.trainIdx].pt for a in good]),
                method=cv2.RANSAC, ransacReprojThreshold=2)
        out.append(M if M is not None else (out[-1] if out else np.float64([[1, 0, 0], [0, 1, 0]])))
    return np.array(out)


def drop_wall(frames, masks, camera, k):
    """Takes out of each mask whatever looks the same as the empty background."""
    h, w = masks[0].shape
    small = [cv2.GaussianBlur(cv2.resize(f, (w, h), interpolation=cv2.INTER_AREA), (0, 0), 1.5) for f in frames]
    picks = np.linspace(0, len(frames) - 1, min(len(frames), 60)).astype(int)
    stack, seen = [], []
    for i in picks:
        stack.append(cv2.warpAffine(small[i], camera[i], (w, h)))
        free = 1 - cv2.dilate(masks[i], np.ones((31, 31), np.uint8))
        seen.append(cv2.warpAffine(free, camera[i], (w, h), flags=cv2.INTER_NEAREST))
    stack, seen = np.array(stack, np.float32), np.array(seen, bool)
    stack[~seen] = np.nan
    with np.errstate(all="ignore"):
        import warnings
        warnings.simplefilter("ignore", RuntimeWarning)
        wall = np.nanmedian(stack, 0)
    out = []
    for f, m, M in zip(small, masks, camera):
        here = cv2.warpAffine(wall, M, (w, h), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderValue=(np.nan,) * 3)
        off = np.abs(f.astype(np.float32) - here).max(2)
        off[np.isnan(off)] = 255
        same = cv2.morphologyEx(((off < 26) & (m > 0)).astype(np.uint8), cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)))
        left = m & (1 - same)
        left = cv2.morphologyEx(left, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)))
        n, label, stats, _ = cv2.connectedComponentsWithStats(left)
        if n > 1:
            left = (stats[label, cv2.CC_STAT_AREA] > 0.02 * stats[1:, cv2.CC_STAT_AREA].max()).astype(np.uint8) * (label > 0)
        # Cloth that happens to match the wall leaves a hole; fill what is enclosed.
        shape, tree = cv2.findContours(left.astype(np.uint8), cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
        left = left.astype(np.uint8).copy()
        for c, t in zip(shape, tree[0] if tree is not None else []):
            if t[3] >= 0:
                hole = np.zeros_like(left)
                cv2.drawContours(hole, [c], -1, 1, -1)
                if (hole & m).sum() > 0.8 * hole.sum():
                    left |= hole
        out.append(left)
    return out


def smooth(a, sigma):
    r = int(3 * sigma)
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    padded = np.pad(a, [(r, r)] + [(0, 0)] * (a.ndim - 1), "edge")
    return np.apply_along_axis(lambda v: np.convolve(v, k / k.sum(), "valid"), 0, padded)


def wanted(gray, mask, marks):
    """How dense the points should be: everywhere on the body, more at its edge and folds."""
    inside = cv2.distanceTransform(mask, cv2.DIST_L2, 5)
    soft = cv2.GaussianBlur(gray, (0, 0), 2).astype(np.float32)
    fold = cv2.magnitude(cv2.Sobel(soft, cv2.CV_32F, 1, 0), cv2.Sobel(soft, cv2.CV_32F, 0, 1))
    fold = np.clip(fold / 60, 0, 1) * (inside > 3)
    # No detail on the head: its outline is enough, and a face is not wanted.
    centre = marks[:11].mean(0)
    radius = max(np.linalg.norm(marks[11] - marks[12]) * 0.55, mask.shape[0] * 0.04)
    yy, xx = np.ogrid[:mask.shape[0], :mask.shape[1]]
    fold[(xx - centre[0]) ** 2 + (yy - centre[1]) ** 2 < radius ** 2] = 0
    return mask * (1 + 6 * np.exp(-((inside / 2.6) ** 2)) + 4 * fold)


def carry_points(grays, masks, poses, count, step, seed=7):
    """`count` points for every `step`-th frame, each following the body by optical flow."""
    rng = np.random.default_rng(seed)
    flow_of = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
    h, w = grays[0].shape
    cell = 12
    gh, gw = h // cell + 1, w // cell + 1

    def sample(weight, n, near=()):
        """n places drawn by weight, each away from the others and from `near`."""
        flat = np.cumsum(weight.ravel(), dtype=np.float64)
        taken = np.zeros((h + 16, w + 16), bool)
        gap = 0.62 * np.sqrt(flat[-1] / count / np.maximum(weight, 1e-3))
        for x, y in near:
            x, y = int(np.clip(x, 0, w - 1)) + 8, int(np.clip(y, 0, h - 1)) + 8
            taken[y - 1:y + 2, x - 1:x + 2] = True
        at = np.searchsorted(flat, rng.random(n * 12) * flat[-1])
        got = []
        for tries, a in enumerate(at):
            y, x = divmod(int(a), w)
            if tries < n * 10 and taken[y + 8, x + 8]:
                continue
            r = int(min(7, gap[y, x]))
            taken[y + 8 - r:y + 9 + r, x + 8 - r:x + 9 + r] = True
            got.append((x, y))
            if len(got) == n:
                break
        return np.array(got, np.float32) + rng.random((n, 2), np.float32)

    def cells(p):
        return (np.clip(p[:, 1], 0, h - 1) // cell).astype(int) * gw + (np.clip(p[:, 0], 0, w - 1) // cell).astype(int)

    target = wanted(grays[0], masks[0], poses[0])
    p = sample(target, count)
    p = p[np.lexsort((p[:, 0] // 32, p[:, 1] // 32))]  # neighbours together pack smaller
    out, moved = [p.copy()], 0
    for i in range(1, len(grays)):
        flow = flow_of.calc(grays[i - 1], grays[i], None)
        # Averaged over the body only, so neighbours move together.
        on_body = cv2.GaussianBlur(masks[i - 1].astype(np.float32), (0, 0), 4)
        flow = cv2.GaussianBlur(flow * masks[i - 1][..., None], (0, 0), 4) / np.maximum(on_body, 1e-3)[..., None]
        x, y = np.clip(p[:, 0], 0, w - 1).astype(int), np.clip(p[:, 1], 0, h - 1).astype(int)
        p = p + flow[y, x]
        if i % step:
            continue
        target = wanted(grays[i], masks[i], poses[i])
        # A point that slipped just off the edge goes back to it.
        gone, nearest = cv2.distanceTransformWithLabels(1 - masks[i], cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL)
        home = np.zeros((nearest.max() + 1, 2), np.float32)
        ys, xs = np.nonzero(masks[i])
        home[nearest[ys, xs]] = np.stack([xs, ys], 1)
        x, y = np.clip(p[:, 0], 0, w - 1).astype(int), np.clip(p[:, 1], 0, h - 1).astype(int)
        slipped = (gone[y, x] > 0) & (gone[y, x] < 9)
        p[slipped] = home[nearest[y, x][slipped]]
        x, y = p[:, 0].astype(int), p[:, 1].astype(int)
        on = (x >= 0) & (y >= 0) & (x < w) & (y < h)
        on[on] = masks[i][y[on], x[on]] > 0
        # Share out per cell: where points crowd, some go to where they are thin.
        weight = np.pad(target, ((0, gh * cell - h), (0, gw * cell - w))).reshape(gh, cell, gw, cell).sum((1, 3)).ravel()
        share = weight / weight.sum() * count
        c = cells(p)
        have = np.bincount(c[on], minlength=gh * gw)
        room = share * 1.5 + 2
        drop = ~on | (rng.random(count) < np.clip(1 - room[c] / np.maximum(have[c], 1), 0, 1))
        drop &= (np.arange(count) + len(out)) % 2 == 0  # only points whose turn it is, see pack()
        have = np.bincount(c[~drop], minlength=gh * gw)
        need = np.clip(share - have, 0, None) / np.maximum(weight, 1e-9)
        lack = target * np.repeat(np.repeat(need.reshape(gh, gw), cell, 0), cell, 1)[:h, :w]
        if drop.any():
            p[drop] = sample(lack if lack.sum() > 0 else target, int(drop.sum()), p[~drop])
            moved += int(drop.sum())
        out.append(p.copy())
    return np.array(out), moved / (count * max(1, len(out) - 1))


GRID, CELL, FAR = 64, 32, 48


def pack(points):
    """Positions in steps of 2 units. Every point is sent in the first and last
    frame, and in between every second frame: even points in even frames, odd
    ones in odd frames. Halfway, the reader puts a point between its two places.

    What is sent is the difference from a guess: the average move of the points
    already written from the same 32-step square, so a swinging limb costs about
    one guess. A point placed anew moves more than FAR and is left out of it.
    """
    q = np.clip(np.round(points / 2) + [512, 100], 0, 1023).astype(int)
    frames, count, _ = q.shape
    low, high = bytearray(), bytearray()
    now = [[0, 0] for _ in range(count)]
    for n in range(frames):
        want = q[n].tolist()
        total = [[0, 0, 0] for _ in range(GRID * GRID)]
        gx = gy = 0
        ex, ey = [], []
        for i in range(count):
            if 0 < n < frames - 1 and (i + n) % 2:
                continue
            (x, y), (ox, oy) = want[i], now[i]
            t = total[(oy // CELL) * GRID + ox // CELL]
            if t[2]:
                gx, gy = (2 * t[0] + t[2]) // (2 * t[2]), (2 * t[1] + t[2]) // (2 * t[2])
            dx, dy = x - ox, y - oy
            ex.append(dx - gx); ey.append(dy - gy)
            if abs(dx) <= FAR and abs(dy) <= FAR:
                t[0] += dx; t[1] += dy; t[2] += 1
            now[i] = want[i]
        for e in ex + ey:
            z = 2 * e if e >= 0 else -2 * e - 1
            low.append(z & 255); high.append(z >> 8)
    return bytes(low) + bytes(high)


def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("video"); a.add_argument("out"); a.add_argument("--model", required=True)
    a.add_argument("--start", type=float, default=0); a.add_argument("--end", type=float, required=True)
    a.add_argument("--points", type=int, default=3200); a.add_argument("--fps", type=int, default=12)
    a.add_argument("--still-at", type=float, default=0); a.add_argument("--check", help="folder for check pictures; these show the video, keep them private")
    o = a.parse_args()

    video = cv2.VideoCapture(o.video)
    rate = video.get(cv2.CAP_PROP_FPS)
    step = max(1, round(rate / o.fps))
    frames = []
    first, last = round(o.start * rate), round(o.end * rate)
    for i in range(last):
        ok, f = video.read()
        if not ok:
            break
        if i >= first:
            frames.append(f)
    H, W = frames[0].shape[:2]
    k = WORK / H
    poses, masks, missed = track_body(frames, o.model, rate)
    grays = [cv2.resize(cv2.cvtColor(f, cv2.COLOR_BGR2GRAY), None, fx=k, fy=k, interpolation=cv2.INTER_AREA) for f in frames]
    small = [cv2.resize(m, grays[0].shape[::-1], interpolation=cv2.INTER_AREA) for m in masks]
    small = [(m > 0).astype(np.uint8) for m in small]
    poses = np.median(np.stack([np.roll(poses, s, 0) if s else poses for s in (-1, 0, 1)]), 0) if len(poses) > 2 else poses
    camera = hold_camera(grays, small)
    small = drop_wall(frames, small, camera, k)
    points, reseeded = carry_points(grays, small, poses * k, o.points, step)
    print(f"{len(frames)} frames, {len(missed)} without a person, {reseeded:.1%} of points placed anew each step")

    # To page space: undo the camera, then follow the hips sideways, slowly.
    keep = np.arange(0, len(frames), step)
    put = lambda M, q: q @ M[:, :2].T + M[:, 2]
    joints = np.array([put(camera[i], poses[i][IDS] * k) for i in keep])
    points = np.array([put(camera[i], points[n]) for n, i in enumerate(keep)])
    hips = joints[:, [6, 7], 0].mean(1)
    centre = smooth(hips, rate / step * 0.9)
    points[:, :, 0] -= centre[:, None]; joints[:, :, 0] -= centre[:, None]

    # One box for the whole loop, 1000 units high, x measured from its middle.
    top, bottom = np.percentile(points[:, :, 1], 0.02), np.percentile(points[:, :, 1], 99.98)
    unit = 1000 / (bottom - top)
    points[:, :, 0] *= unit; points[:, :, 1] = (points[:, :, 1] - top) * unit
    joints[:, :, 0] *= unit; joints[:, :, 1] = (joints[:, :, 1] - top) * unit
    half = float(np.percentile(np.abs(points[:, :, 0]), 99.98))

    still = min(len(keep) - 1, round(o.still_at * rate / step))
    meta = {
        "fps": rate / step, "frames": len(keep), "points": o.points, "half": round(half),
        "still": still, "sourceFps": rate, "sourceStart": first, "sourceStep": step, "width": W, "height": H,
        "jointNames": list(JOINTS),
        "joints": np.round(joints).astype(int).reshape(len(keep), -1).tolist(),
        # Video pixels in one unit, and how far the page moved him sideways, in units.
        "pixels": round(1 / (unit * k), 4),
        "centre": np.round(centre * unit).astype(int).tolist(),
        # Where the tracker found each joint, in pixels of the video itself.
        "found": np.round(poses[keep][:, IDS]).astype(int).reshape(len(keep), -1).tolist(),
    }
    os.makedirs(o.out, exist_ok=True)
    with open(os.path.join(o.out, "joints.json"), "w") as f:
        json.dump(meta, f, separators=(",", ":"))
    path = os.path.join(o.out, "points.bin")
    with open(path, "wb") as f:
        f.write(gzip.compress(pack(points), 9, mtime=0))
    print(f"{path}: {os.path.getsize(path):,} bytes, {len(keep)} frames at {meta['fps']:g} a second, half width {half:.0f}")

    s = 1.3  # the still, drawn from the points alone, four times too large and then shrunk
    still_w, still_h = int(round(2 * half * s)), int(round(1000 * s))
    img = np.zeros((still_h * 4, still_w * 4), np.float32)
    for x, y in points[still]:
        cv2.circle(img, (int((x + half) * s * 4), int(y * s * 4)), 7, 1.0, -1)
    img = cv2.resize(img, (still_w, still_h), interpolation=cv2.INTER_AREA)
    img = np.clip(0.95 * img + 0.5 * cv2.GaussianBlur(img, (0, 0), 5), 0, 1)
    cv2.imwrite(os.path.join(o.out, "still.webp"), (img * 255).astype(np.uint8), [cv2.IMWRITE_WEBP_QUALITY, 60])

    if o.check:
        os.makedirs(o.check, exist_ok=True)
        tiles = []
        for n in np.linspace(0, len(keep) - 1, 40).astype(int):
            pic = np.zeros((500, 400, 3), np.uint8)
            for x, y in points[n]:
                cv2.circle(pic, (int(x / 2 + 200), int(y / 2)), 1, (255, 255, 255), -1)
            for x, y in joints[n]:
                cv2.rectangle(pic, (int(x / 2 + 197), int(y / 2 - 3)), (int(x / 2 + 203), int(y / 2 + 3)), (0, 200, 255), 1)
            f = cv2.resize(frames[keep[n]], (281, 500)); m = cv2.resize(small[keep[n]], (281, 500), interpolation=cv2.INTER_NEAREST)
            f[m == 0] //= 3
            cv2.putText(pic, str(n), (5, 30), 0, 0.9, (120, 255, 120), 2)
            tiles.append(np.hstack([f, pic]))
        for page in range(4):
            t = tiles[page * 10:page * 10 + 10]
            cv2.imwrite(os.path.join(o.check, f"check-{page}.png"), np.vstack([np.hstack(t[:5]), np.hstack(t[5:])]))


if __name__ == "__main__":
    main()
