"""Bake Hue scene thumbnails in one headless Blender process."""

from __future__ import annotations

import json
import math
import os
import sys
from pathlib import Path
from typing import Any

import bpy
from mathutils import Vector

TOTAL_ENERGY = 140.0
LIGHT_RADIUS = 3.0
LIGHT_SIZE = 1.15
CUBE_CENTER = Vector((0.0, 0.545, 0.0))
# The third light is a small spot on the cube's top-right edge, so its color reads apart from the other two.
THIRD_LIGHT_SIZE = LIGHT_SIZE * 0.3
THIRD_LIGHT_SPREAD = math.radians(55.0)
THIRD_LIGHT_TARGET = Vector((0.4, 0.945, 0.0))
# Narrowing the spread keeps the power but concentrates it 6 to 8 times on the cube. A quarter keeps it from taking over.
THIRD_LIGHT_GAIN = 0.25
SAMPLES = 40


def main() -> None:
    scenes = load_scenes()
    if len(scenes) == 0:
        raise SystemExit("no scenes to render")
    build_studio()
    for scene in scenes:
        render_scene(scene)


def load_scenes() -> list[dict[str, Any]]:
    raw = payload_text()
    parsed = json.loads(raw)
    if not isinstance(parsed, list):
        raise SystemExit("thumbnail payload must be a list")
    scenes: list[dict[str, Any]] = []
    for item in parsed:
        if not isinstance(item, dict):
            raise SystemExit("thumbnail payload entries must be objects")
        scenes.append(item)
    return scenes


def payload_text() -> str:
    if "--" in sys.argv:
        args = sys.argv[sys.argv.index("--") + 1 :]
        if len(args) == 1 and args[0] != "-":
            return args[0]
        if len(args) == 1 and args[0] == "-":
            return sys.stdin.read()
    text = sys.stdin.read()
    if text.strip() == "":
        raise SystemExit("thumbnail payload is empty")
    return text


def build_studio() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.render.resolution_x = 320
    scene.render.resolution_y = 180
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = False
    scene.cycles.samples = SAMPLES
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = "OPENIMAGEDENOISE"
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "None"
    choose_device(scene)

    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    background = world.node_tree.nodes["Background"]
    background.inputs["Color"].default_value = (0.005, 0.005, 0.005, 1.0)
    background.inputs["Strength"].default_value = 1.0

    add_floor()
    add_pedestal()
    add_cube()
    add_camera()
    first, second, third = light_directions()
    add_area_light("StudioLight1", first)
    add_area_light("StudioLight2", second)
    light = add_area_light("StudioLight3", third)
    light.data.size = THIRD_LIGHT_SIZE
    light.data.spread = THIRD_LIGHT_SPREAD
    aim(light, blender_point(THIRD_LIGHT_TARGET))


def choose_device(scene: bpy.types.Scene) -> None:
    prefs = bpy.context.preferences.addons["cycles"].preferences
    try:
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
    except Exception:
        scene.cycles.device = "CPU"
        return
    metal = False
    for device in prefs.devices:
        device.use = device.type == "METAL"
        metal = metal or device.use
    scene.cycles.device = "GPU" if metal else "CPU"


def add_floor() -> None:
    bpy.ops.mesh.primitive_plane_add(size=12.0, location=(0.0, 0.0, 0.0))
    floor = bpy.context.object
    floor.name = "StudioFloor"
    floor.data.materials.append(matte("Floor", (0.055, 0.054, 0.06, 1.0)))


def add_pedestal() -> None:
    bpy.ops.mesh.primitive_cylinder_add(radius=0.98, depth=0.13, location=(0.0, 0.0, 0.065))
    pedestal = bpy.context.object
    pedestal.name = "StudioPedestal"
    pedestal.data.materials.append(matte("Pedestal", (0.64, 0.62, 0.60, 1.0), roughness=0.38))


def add_cube() -> None:
    bpy.ops.mesh.primitive_cube_add(size=0.80, location=blender_point(CUBE_CENTER))
    cube = bpy.context.object
    cube.name = "StudioCube"
    bevel = cube.modifiers.new("Round", "BEVEL")
    bevel.width = 0.048
    bevel.segments = 4
    bevel.limit_method = "ANGLE"
    cube.data.materials.append(matte("Cube", (0.82, 0.80, 0.77, 1.0), roughness=0.55, coat=0.25, coat_roughness=0.15))


def add_camera() -> None:
    camera_data = bpy.data.cameras.new("StudioCamera")
    camera_data.sensor_fit = "VERTICAL"
    camera_data.angle = 2.0 * math.atan(0.51)
    camera = bpy.data.objects.new("StudioCamera", camera_data)
    bpy.context.scene.collection.objects.link(camera)
    camera.location = blender_point(Vector((1.68, 1.16, 1.96)))
    aim(camera, blender_point(Vector((0.0, 0.36, 0.0))))
    bpy.context.scene.camera = camera


def light_directions() -> list[Vector]:
    origins = (
        Vector((-2.2, 1.8, 1.5)),
        Vector((2.2, 1.5, 1.2)),
        Vector((0.107, 1.402, -0.504)),
    )
    return [(origin - CUBE_CENTER).normalized() for origin in origins]


def add_area_light(name: str, direction: Vector) -> bpy.types.Object:
    data = bpy.data.lights.new(name, "AREA")
    data.shape = "SQUARE"
    data.size = LIGHT_SIZE
    data.energy = 0.0
    light = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(light)
    light.location = blender_point(CUBE_CENTER + direction * LIGHT_RADIUS)
    aim(light, blender_point(CUBE_CENTER))
    return light


def render_scene(scene: dict[str, Any]) -> None:
    out_path = Path(str(scene["outPath"]))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    colors, shares = light_setup(scene)
    ember = ember_level(scene.get("brightness"))
    energy = TOTAL_ENERGY * ember
    for index in range(3):
        light = bpy.data.objects[f"StudioLight{index + 1}"]
        light.data.color = colors[index]
        light.data.energy = energy * shares[index] * (THIRD_LIGHT_GAIN if index == 2 else 1.0)
    write_still(out_path)


def light_setup(scene: dict[str, Any]) -> tuple[list[tuple[float, float, float]], list[float]]:
    slots = color_slots(scene)
    if len(slots) == 0:
        grey = srgb_to_linear_rgb(184, 173, 158)
        return [grey, grey, grey], [0.5, 0.3, 0.2]
    if len(slots) == 1:
        color = slots[0][0]
        return [color, color, color], [0.5, 0.3, 0.2]
    if len(slots) == 2:
        first, second = slots
        total = first[1] + second[1]
        if total <= 0:
            total = 1.0
        return [first[0], second[0], first[0]], [first[1] / total, second[1] / total, 0.0]
    top = slots[:3]
    total = sum(share for _, share in top)
    if total <= 0:
        total = 1.0
    colors = [top[0][0], top[1][0], top[2][0]]
    shares = [top[0][1] / total, top[1][1] / total, top[2][1] / total]
    return colors, shares


def color_slots(scene: dict[str, Any]) -> list[tuple[tuple[float, float, float], float]]:
    allocation = scene.get("allocation")
    slots: list[tuple[tuple[float, float, float], float]] = []
    if isinstance(allocation, list):
        for entry in allocation:
            if not isinstance(entry, dict):
                continue
            color = parse_css(entry.get("css"))
            percent = entry.get("percent")
            if color is None or not isinstance(percent, (int, float)):
                continue
            slots.append((color, float(percent)))
            if len(slots) == 3:
                break
    if len(slots) > 0:
        return slots
    colors = scene.get("colors")
    if isinstance(colors, list):
        for css in colors:
            color = parse_css(css)
            if color is None:
                continue
            slots.append((color, 100.0))
            if len(slots) == 3:
                break
    if len(slots) == 0:
        mirek = scene.get("mirek")
        if isinstance(mirek, (int, float)) and mirek > 0:
            slots.append((mirek_color(float(mirek)), 100.0))
    return slots


def ember_level(brightness: object) -> float:
    level = 70.0 if brightness is None else float(brightness)
    return max(0.25, (level / 100.0) ** 0.45)


def write_still(out_path: Path) -> None:
    scene = bpy.context.scene
    tmp = out_path.with_name(out_path.name + ".tmp")
    wrote = render_format(scene, tmp, "WEBP", 85)
    if wrote is None:
        wrote = render_format(scene, tmp, "PNG", 85)
    if wrote is None or not wrote.is_file() or wrote.stat().st_size == 0:
        raise SystemExit(f"render wrote no image for {out_path}")
    os.replace(wrote, out_path)


def render_format(scene: bpy.types.Scene, tmp: Path, image_format: str, quality: int) -> Path | None:
    scene.render.image_settings.file_format = image_format
    scene.render.image_settings.quality = quality
    scene.render.filepath = str(tmp)
    bpy.ops.render.render(write_still=True)
    candidates = [tmp, Path(str(tmp) + ".webp"), Path(str(tmp) + ".png"), tmp.with_suffix(".webp"), tmp.with_suffix(".png")]
    for candidate in candidates:
        if candidate.is_file() and candidate.stat().st_size > 0:
            return candidate
    return None


def matte(
    name: str,
    color: tuple[float, float, float, float],
    roughness: float = 0.72,
    coat: float = 0.0,
    coat_roughness: float = 0.03,
) -> bpy.types.Material:
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    principled = material.node_tree.nodes["Principled BSDF"]
    principled.inputs["Base Color"].default_value = color
    principled.inputs["Roughness"].default_value = roughness
    if "Specular IOR Level" in principled.inputs:
        principled.inputs["Specular IOR Level"].default_value = 0.25
    if coat > 0.0 and "Coat Weight" in principled.inputs:
        principled.inputs["Coat Weight"].default_value = coat
        principled.inputs["Coat Roughness"].default_value = coat_roughness
    return material


def aim(obj: bpy.types.Object, target: Vector) -> None:
    direction = target - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def blender_point(point: Vector) -> Vector:
    return Vector((point.x, -point.z, point.y))


def parse_css(value: object) -> tuple[float, float, float] | None:
    if not isinstance(value, str) or not value.startswith("rgb(") or not value.endswith(")"):
        return None
    parts = value[4:-1].split()
    if len(parts) != 3:
        return None
    try:
        red, green, blue = (int(part) for part in parts)
    except ValueError:
        return None
    return srgb_to_linear_rgb(red, green, blue)


def srgb_to_linear_rgb(red: int, green: int, blue: int) -> tuple[float, float, float]:
    return (srgb_to_linear(red), srgb_to_linear(green), srgb_to_linear(blue))


def srgb_to_linear(channel: int) -> float:
    value = max(0.0, min(1.0, channel / 255.0))
    if value <= 0.04045:
        return value / 12.92
    return ((value + 0.055) / 1.055) ** 2.4


def mirek_color(mirek: float) -> tuple[float, float, float]:
    kelvin = min(12000.0, max(1000.0, 1_000_000.0 / mirek))
    temp = kelvin / 100.0
    red = 255.0 if temp <= 66 else clamp_byte(329.698727446 * (temp - 60) ** -0.1332047592)
    green = 99.4708025861 * math.log(temp) - 161.1195681661 if temp <= 66 else 288.1221695283 * (temp - 60) ** -0.0755148492
    blue = 255.0 if temp >= 66 else (0.0 if temp <= 19 else 138.5177312231 * math.log(temp - 10) - 305.0447927307)
    return srgb_to_linear_rgb(int(round(red)), int(round(clamp_byte(green))), int(round(clamp_byte(blue))))


def clamp_byte(value: float) -> float:
    return min(255.0, max(0.0, value))


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception as error:
        print(f"scene thumbnail render failed: {error}", file=sys.stderr)
        raise SystemExit(1) from error
