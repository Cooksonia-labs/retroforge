// Painted interior plaster or a stained ceiling: flat colour, faint mottling,
// scuffs near the floor. For apartments, corridors and offices.
shader_type spatial;
#include "res://shaders/noise.gdshaderinc"
uniform vec3 color : source_color = vec3(0.55, 0.52, 0.47);
uniform float rough = 0.85;
uniform float grime = 0.4;
varying vec3 wp;
void vertex() { wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; }
void fragment() {
	vec3 wn = normalize((INV_VIEW_MATRIX * vec4(NORMAL, 0.0)).xyz);
	vec2 uv = abs(wn.y) > 0.5 ? wp.xz : (abs(wn.x) > 0.5 ? wp.zy : wp.xy);
	float m = fbm(uv * 1.3);
	float scuff = smoothstep(0.9, 0.0, wp.y) * smoothstep(0.55, 0.75, fbm(uv * 6.0)) * grime;
	ALBEDO = color * (0.88 + 0.2 * m) * (1.0 - scuff * 0.4);
	ROUGHNESS = rough;
}
