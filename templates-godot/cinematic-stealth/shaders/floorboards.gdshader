// Varnished floorboards, or polished linoleum when planks = 0.
shader_type spatial;
#include "res://shaders/noise.gdshaderinc"
uniform vec3 color : source_color = vec3(0.24, 0.15, 0.09);
uniform float planks = 1.0;
uniform float rough = 0.35;
varying vec3 wp;
void vertex() { wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; }
void fragment() {
	vec2 uv = wp.xz;
	vec3 col = color;
	float rgh = rough;
	if (planks > 0.5) {
		float row = floor(uv.y / 0.14);
		float off = hash12(vec2(row, 3.0)) * 2.0;
		float seam = 1.0 - smoothstep(0.0, 0.006, min(fract(uv.y / 0.14), 1.0 - fract(uv.y / 0.14)) * 0.14);
		float end = 1.0 - smoothstep(0.0, 0.004, abs(fract((uv.x + off) / 1.2) - 0.5) * 1.2 - 0.596);
		float grain = fbm(vec2((uv.x + off) * 1.5, uv.y * 40.0));
		col *= (0.7 + 0.5 * grain) * (0.85 + 0.3 * hash12(vec2(row, floor((uv.x + off) / 1.2))));
		col *= 1.0 - max(seam, end) * 0.6;
		rgh += max(seam, end) * 0.4;
	} else {
		col *= 0.9 + 0.15 * fbm(uv * 3.0);
	}
	ALBEDO = col;
	ROUGHNESS = rgh + (fbm(uv * 9.0) - 0.5) * 0.15;
}
