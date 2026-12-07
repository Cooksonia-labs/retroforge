// Quovel stealth -- the visible cone of light under a lamp: the image the
// whole genre is remembered by. Additive, soft at the edges, brightest at the
// lamp and fading toward the floor. Works on both renderers (the desktop's
// volumetric fog adds real shafts on top). Purely decoration: who can see
// whom is stealth_light.gd's contribution().
shader_type spatial;
render_mode blend_add, unshaded, cull_disabled, depth_draw_never, shadows_disabled, fog_disabled;

uniform vec3 color : source_color = vec3(1.0, 0.75, 0.45);
uniform float strength = 0.22;
uniform float height = 2.7;

varying float along;

void vertex() {
	along = clamp(0.5 - VERTEX.y / height, 0.0, 1.0);
}

float h21(vec2 p) {
	return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

void fragment() {
	float facing = abs(dot(normalize(NORMAL), normalize(VIEW)));
	float edge = pow(facing, 2.2);
	float fade = (1.0 - along) * (1.0 - along * 0.35);
	float motes = 0.85 + 0.15 * h21(floor(FRAGCOORD.xy * 0.5) + floor(TIME * 8.0));
	ALBEDO = color * strength * edge * fade * motes;
}
