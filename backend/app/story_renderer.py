from __future__ import annotations

from pathlib import Path
from typing import Optional

import cv2
import imageio.v2 as imageio
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from .schemas import AnalysisResult, FramePose


def _load_font(size: int, bold: bool = True) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = (
        [
            "C:/Windows/Fonts/bahnschrift.ttf",
            "C:/Windows/Fonts/arialbd.ttf",
            "C:/Windows/Fonts/segoeuib.ttf",
            "C:/Windows/Fonts/impact.ttf",
        ]
        if bold
        else [
            "C:/Windows/Fonts/bahnschrift.ttf",
            "C:/Windows/Fonts/segoeui.ttf",
            "C:/Windows/Fonts/arial.ttf",
        ]
    )
    for path in candidates:
        if Path(path).exists():
            try:
                return ImageFont.truetype(path, size=size)
            except Exception:
                continue
    return ImageFont.load_default()


def _find_nearest_pose(frames: list[FramePose], timestamp: float) -> Optional[FramePose]:
    if not frames:
        return None
    # Binary search by timestamp
    lo, hi = 0, len(frames) - 1
    while lo < hi:
        mid = (lo + hi) // 2
        if frames[mid].timestamp < timestamp:
            lo = mid + 1
        else:
            hi = mid
    if lo > 0 and abs(frames[lo - 1].timestamp - timestamp) < abs(frames[lo].timestamp - timestamp):
        return frames[lo - 1]
    return frames[lo]


def _crop_and_fit_video_frame(
    rgb_frame: np.ndarray,
    box_w: int,
    box_h: int,
) -> tuple[Image.Image, float, float, float, float]:
    """
    Center-crop or fit source video into the Story card box while returning coordinate
    transform parameters (offset_x, offset_y, scaled_w, scaled_h) so normalized [0..1]
    pose coordinates map accurately onto the cropped viewport.
    """
    src_h, src_w = rgb_frame.shape[:2]
    src_aspect = src_w / max(src_h, 1)
    box_aspect = box_w / max(box_h, 1)

    if src_aspect > box_aspect:
        # Source is wider than viewport: match height, center-crop horizontally (unless very wide)
        if src_aspect > 1.35:
            # Landscape video: fit width with subtle dark letterbox so lifter isn't cropped out
            scale = box_w / src_w
            scaled_w = box_w
            scaled_h = int(round(src_h * scale))
            resized = cv2.resize(rgb_frame, (scaled_w, scaled_h), interpolation=cv2.INTER_AREA)
            canvas = Image.new("RGB", (box_w, box_h), (18, 18, 22))
            off_y = (box_h - scaled_h) // 2
            canvas.paste(Image.fromarray(resized), (0, off_y))
            return canvas, 0.0, float(off_y), float(scaled_w), float(scaled_h)
        else:
            scale = box_h / src_h
            scaled_w = int(round(src_w * scale))
            scaled_h = box_h
            resized = cv2.resize(rgb_frame, (scaled_w, scaled_h), interpolation=cv2.INTER_AREA)
            crop_x = (scaled_w - box_w) // 2
            cropped = resized[:, crop_x : crop_x + box_w]
            return Image.fromarray(cropped), float(-crop_x), 0.0, float(scaled_w), float(scaled_h)
    else:
        # Portrait / tall video: match width, center-crop excess height
        scale = box_w / src_w
        scaled_w = box_w
        scaled_h = int(round(src_h * scale))
        resized = cv2.resize(rgb_frame, (scaled_w, scaled_h), interpolation=cv2.INTER_AREA)
        crop_y = (scaled_h - box_h) // 2
        cropped = resized[crop_y : crop_y + box_h, :]
        return Image.fromarray(cropped), 0.0, float(-crop_y), float(scaled_w), float(scaled_h)


def _draw_skeleton_on_card(
    card_img: Image.Image,
    pose: Optional[FramePose],
    dominant_side: str,
    off_x: float,
    off_y: float,
    scaled_w: float,
    scaled_h: float,
    trail_points: list[tuple[float, float]],
) -> None:
    if not pose or not pose.detected:
        return

    draw = ImageDraw.Draw(card_img, "RGBA")
    joints = pose.joints

    def to_px(nx: float, ny: float) -> tuple[float, float]:
        return (off_x + nx * scaled_w, off_y + ny * scaled_h)

    # Segments matching the reference concept: both legs, pelvis bridge, dominant torso + arm
    segments = [
        ("left_ankle", "left_knee"),
        ("left_knee", "left_hip"),
        ("right_ankle", "right_knee"),
        ("right_knee", "right_hip"),
        ("left_hip", "right_hip"),
        (f"{dominant_side}_hip", f"{dominant_side}_shoulder"),
        (f"{dominant_side}_shoulder", f"{dominant_side}_elbow"),
        (f"{dominant_side}_elbow", f"{dominant_side}_wrist"),
    ]

    # Subtle bar path trail
    if len(trail_points) >= 2:
        px_trail = [to_px(bx, by) for bx, by in trail_points[-45:]]
        draw.line(px_trail, fill=(242, 204, 15, 145), width=3)

    # Electric Blue skeleton lines (Hevy palette)
    for a_name, b_name in segments:
        ja = joints.get(a_name)
        jb = joints.get(b_name)
        if ja and jb and ja.visibility >= 0.30 and jb.visibility >= 0.30:
            pa = to_px(ja.x, ja.y)
            pb = to_px(jb.x, jb.y)
            draw.line([pa, pb], fill=(29, 155, 240, 245), width=3)

    # White joint nodes
    active_joint_names = {
        "left_ankle",
        "left_knee",
        "left_hip",
        "right_ankle",
        "right_knee",
        "right_hip",
        f"{dominant_side}_shoulder",
        f"{dominant_side}_elbow",
        f"{dominant_side}_wrist",
    }
    r_node = 4.5
    for j_name in active_joint_names:
        j = joints.get(j_name)
        if j and j.visibility >= 0.30:
            px, py = to_px(j.x, j.y)
            draw.ellipse(
                (px - r_node, py - r_node, px + r_node, py + r_node),
                fill=(255, 255, 255, 255),
                outline=(30, 30, 35, 180),
                width=1,
            )

    # Yellow barbell collar marker with dark translucent halo (like reference screenshot)
    if pose.bar_x is not None and pose.bar_y is not None:
        bx, by = to_px(pose.bar_x, pose.bar_y)
        r_halo = 13.0
        r_dot = 5.5
        draw.ellipse(
            (bx - r_halo, by - r_halo, bx + r_halo, by + r_halo),
            fill=(20, 20, 24, 150),
            outline=(245, 209, 66, 90),
            width=1,
        )
        draw.ellipse(
            (bx - r_dot, by - r_dot, bx + r_dot, by + r_dot),
            fill=(245, 209, 66, 255),
        )


def _build_static_story_template(
    analysis: AnalysisResult,
    canvas_w: int,
    canvas_h: int,
    chart_rect: tuple[int, int, int, int],
) -> tuple[Image.Image, tuple[int, int, int, int]]:
    """
    Pre-render static background, headers ('SQUAT' / '5 REPS'), chart container,
    concentric phase bands, rep numbers, rep times, and yellow bar-height curve once
    so per-frame rendering only composites the video card + white playhead cursor!
    """
    bg = Image.new("RGB", (canvas_w, canvas_h), (0, 0, 0))
    draw = ImageDraw.Draw(bg, "RGBA")

    font_header = _load_font(46, bold=True)
    font_rep_num = _load_font(18, bold=True)
    font_rep_time = _load_font(17, bold=True)
    font_footer = _load_font(14, bold=True)

    cx0, cy0, cx1, cy1 = chart_rect
    header_y = cy0 - 66

    # Lift Title (left) & Rep Count (right in Hevy Electric Blue)
    lift_label = {
        "squat": "SQUAT",
        "bench": "BENCH PRESS",
        "deadlift": "DEADLIFT",
    }.get(analysis.lift_type, analysis.lift_type.upper())

    rep_count = analysis.summary.rep_count
    rep_label = f"{rep_count} {'REP' if rep_count == 1 else 'REPS'}"

    draw.text((cx0 + 2, header_y), lift_label, font=font_header, fill=(255, 255, 255, 255))
    rep_bbox = draw.textbbox((0, 0), rep_label, font=font_header)
    rep_tw = rep_bbox[2] - rep_bbox[0]
    draw.text((cx1 - rep_tw - 2, header_y), rep_label, font=font_header, fill=(29, 155, 240, 255))

    # Rounded matte charcoal telemetry card
    draw.rounded_rectangle(
        [cx0, cy0, cx1, cy1],
        radius=16,
        fill=(22, 22, 24, 255),
        outline=(42, 42, 48, 255),
        width=1,
    )

    # Inner plot bounds inside chart card
    plot_x0 = cx0 + 24
    plot_x1 = cx1 - 24
    plot_y0 = cy0 + 40
    plot_y1 = cy1 - 42
    plot_w = max(1, plot_x1 - plot_x0)
    plot_h = max(1, plot_y1 - plot_y0)

    duration = max(0.01, analysis.metadata.duration)

    def time_to_x(t: float) -> float:
        return plot_x0 + np.clip(t / duration, 0.0, 1.0) * plot_w

    def height_to_y(h_val: float) -> float:
        return plot_y1 - np.clip(h_val, 0.0, 1.0) * plot_h

    # Subtle baseline grid lines
    for frac in (0.0, 0.5, 1.0):
        gy = plot_y0 + frac * plot_h
        draw.line([(plot_x0, gy), (plot_x1, gy)], fill=(255, 255, 255, 16), width=1)

    # Concentric phase vertical bands + rep numbers + concentric durations
    for rep in analysis.reps:
        rx0 = time_to_x(rep.concentric_start_time)
        rx1 = max(rx0 + 4.0, time_to_x(rep.end_time))
        mid_x = 0.5 * (rx0 + rx1)

        draw.rectangle(
            [rx0, plot_y0, rx1, plot_y1],
            fill=(29, 155, 240, 52),
        )

        # Rep number centered above band
        num_str = str(rep.rep_number)
        nb = draw.textbbox((0, 0), num_str, font=font_rep_num)
        nw = nb[2] - nb[0]
        draw.text((mid_x - nw / 2, cy0 + 12), num_str, font=font_rep_num, fill=(225, 225, 232, 255))

        # Concentric duration below band (highlight slowest grind rep in Hevy PRO gold)
        time_str = f"{rep.concentric_duration:.1f}s"
        tb = draw.textbbox((0, 0), time_str, font=font_rep_time)
        tw = tb[2] - tb[0]
        time_color = (242, 204, 15, 255) if rep.is_slowest and len(analysis.reps) > 1 else (232, 232, 238, 255)
        draw.text((mid_x - tw / 2, plot_y1 + 10), time_str, font=font_rep_time, fill=time_color)

    # Electric sky-blue bar-height curve
    curve_pts: list[tuple[float, float]] = []
    for fp in analysis.frames:
        if fp.bar_height is not None:
            curve_pts.append((time_to_x(fp.timestamp), height_to_y(fp.bar_height)))
    if len(curve_pts) >= 2:
        draw.line(curve_pts, fill=(56, 189, 248, 255), width=3)

    # Footer captions below chart card
    footer_y = cy1 + 14
    draw.text((cx0 + 4, footer_y), "BAR HEIGHT", font=font_footer, fill=(142, 142, 147, 255))
    right_caption = "REP TIME · SECONDS"
    rc_box = draw.textbbox((0, 0), right_caption, font=font_footer)
    rc_w = rc_box[2] - rc_box[0]
    draw.text((cx1 - rc_w - 4, footer_y), right_caption, font=font_footer, fill=(29, 155, 240, 255))

    return bg, (plot_x0, plot_y0, plot_x1, plot_y1)


def render_story_video(
    source_video_path: Path,
    analysis: AnalysisResult,
    output_mp4_path: Path,
) -> Path:
    """
    Render a 720x1280 (9:16 Instagram Story) H.264 MP4 composite with:
    - Rounded top video viewport + pose skeleton + yellow bar collar marker
    - Lift title + rep count header
    - Bar height chart + concentric bands + synced moving white playhead cursor
    """
    canvas_w, canvas_h = 720, 1280
    pad_x = 36
    video_x0, video_y0 = pad_x, 44
    video_w = canvas_w - 2 * pad_x  # 648
    video_h = 780

    chart_rect = (pad_x, 912, canvas_w - pad_x, 1188)
    base_template, plot_bounds = _build_static_story_template(
        analysis=analysis,
        canvas_w=canvas_w,
        canvas_h=canvas_h,
        chart_rect=chart_rect,
    )
    plot_x0, plot_y0, plot_x1, plot_y1 = plot_bounds

    # Rounded mask for video viewport
    video_mask = Image.new("L", (video_w, video_h), 0)
    mask_draw = ImageDraw.Draw(video_mask)
    mask_draw.rounded_rectangle([0, 0, video_w - 1, video_h - 1], radius=22, fill=255)

    cap = cv2.VideoCapture(str(source_video_path))
    if not cap.isOpened():
        raise ValueError(f"Could not open source video for export: {source_video_path}")
    if hasattr(cv2, "CAP_PROP_ORIENTATION_AUTO"):
        cap.set(cv2.CAP_PROP_ORIENTATION_AUTO, 1)

    src_fps = float(cap.get(cv2.CAP_PROP_FPS) or analysis.metadata.fps or 30.0)
    if src_fps <= 1.0 or src_fps > 240.0:
        src_fps = 30.0

    # Export at up to 30fps for fast encoding & universal Story playback
    export_stride = max(1, int(round(src_fps / 30.0)))
    export_fps = src_fps / export_stride

    output_mp4_path.parent.mkdir(parents=True, exist_ok=True)
    duration = max(0.01, analysis.metadata.duration)
    trail: list[tuple[float, float]] = []

    writer = imageio.get_writer(
        str(output_mp4_path),
        fps=export_fps,
        codec="libx264",
        quality=8,
        pixelformat="yuv420p",
        macro_block_size=16,
    )

    frame_idx = 0
    try:
        while True:
            ret, bgr = cap.read()
            if not ret:
                break
            if frame_idx % export_stride != 0:
                frame_idx += 1
                continue

            pos_msec = cap.get(cv2.CAP_PROP_POS_MSEC)
            t_sec = (float(pos_msec) / 1000.0) if (pos_msec and pos_msec > 0 and frame_idx > 0) else (frame_idx / src_fps)

            pose = _find_nearest_pose(analysis.frames, t_sec)
            if pose and pose.bar_x is not None and pose.bar_y is not None:
                trail.append((pose.bar_x, pose.bar_y))

            rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
            card_img, off_x, off_y, scaled_w, scaled_h = _crop_and_fit_video_frame(rgb, video_w, video_h)
            _draw_skeleton_on_card(
                card_img=card_img,
                pose=pose,
                dominant_side=analysis.summary.dominant_side,
                off_x=off_x,
                off_y=off_y,
                scaled_w=scaled_w,
                scaled_h=scaled_h,
                trail_points=trail,
            )

            frame_canvas = base_template.copy()
            frame_canvas.paste(card_img, (video_x0, video_y0), mask=video_mask)

            # White vertical playhead cursor across chart
            draw = ImageDraw.Draw(frame_canvas, "RGBA")
            cursor_x = plot_x0 + np.clip(t_sec / duration, 0.0, 1.0) * (plot_x1 - plot_x0)
            draw.line(
                [(cursor_x, plot_y0 - 16), (cursor_x, plot_y1 + 8)],
                fill=(255, 255, 255, 240),
                width=2,
            )

            writer.append_data(np.asarray(frame_canvas))
            frame_idx += 1
    finally:
        cap.release()
        writer.close()

    return output_mp4_path
