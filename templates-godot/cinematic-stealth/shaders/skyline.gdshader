// Distant towers: dark facades with a sparse grid of lit windows, warm and
// cold, a few going on and off as the night goes. Decoration only.
shader_type spatial;
render_mode shadows_disabled;
#include "res://shaders/noise.gdshaderinc"

uniform float seed = 0.0;
uniform float lit = 0.22;
uniform float glow = 0.7;
varying vec3 wp;

void vertex() { wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; }

void fragment() {
	vec3 wn = normalize((INV_VIEW_MATRIX * vec4(NORMAL, 0.0)).xyz);
	vec2 uv = abs(wn.x) > 0.5 ? wp.zy : wp.xy;
	vec2 cell = floor(uv / vec2(1.6, 3.4));
	vec2 f = fract(uv / vec2(1.6, 3.4));
	float win = step(0.2, f.x) * step(f.x, 0.8) * step(0.3, f.y) * step(f.y, 0.75);
	float on = step(1.0 - lit, hash12(cell + seed + floor(TIME * 0.02 + hash12(cell) * 50.0) * 0.001));
	float warm = hash12(cell + seed + 5.0);
	vec3 wc = mix(vec3(1.0, 0.75, 0.45), vec3(0.75, 0.85, 1.0), step(0.6, warm));
	// A facade, not a slab: glass panes that catch the sky between concrete
	// floor bands and mullions, each building its own shade.
	float tone = 0.035 + 0.05 * hash12(vec2(seed, 1.0));
	float band = step(0.92, fract(uv.y / 3.4));
	float mull = step(0.94, fract(uv.x / 1.6));
	float glass = (1.0 - band) * (1.0 - mull);
	ALBEDO = mix(vec3(tone * 1.6), vec3(tone * 0.5, tone * 0.6, tone * 0.75), glass);
	METALLIC = glass * 0.7;
	ROUGHNESS = mix(0.8, 0.12 + 0.2 * hash12(cell + seed), glass);
	EMISSION = wc * win * on * (0.6 + 0.8 * hash12(cell + 2.0)) * glow * step(abs(wn.y), 0.5);
}
