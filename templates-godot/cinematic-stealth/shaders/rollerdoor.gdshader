// Painted steel roller shutter: horizontal ribs, chipped paint, rust at the foot.
shader_type spatial;
#include "res://shaders/noise.gdshaderinc"
uniform vec3 paint : source_color = vec3(0.23, 0.26, 0.28);
varying vec3 wp;
void vertex() { wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; }
float rib(float y) { return 0.5 + 0.5 * sin(y * 6.2831 / 0.075); }
void fragment() {
	vec2 uv = wp.xy;
	float chip = smoothstep(0.72, 0.75, fbm(uv * 7.0)) * 0.7;
	float rust = smoothstep(2.2, 1.2, wp.y) * smoothstep(0.4, 0.7, fbm(uv * 3.0 + 9.0));
	vec3 col = paint * (0.85 + 0.3 * fbm(uv * 2.0));
	col = mix(col, vec3(0.25, 0.25, 0.25), chip);
	col = mix(col, vec3(0.24, 0.10, 0.04), rust);
	float streak = smoothstep(0.5, 0.75, fbm(vec2(uv.x * 8.0, uv.y * 0.4)));
	ALBEDO = col * (1.0 - streak * 0.35);
	METALLIC = mix(0.35, 0.9, chip) * (1.0 - rust);
	ROUGHNESS = mix(0.42, 0.75, rust) - streak * 0.15;
	float e = 0.002;
	float g = (rib(uv.y + e) - rib(uv.y)) / e * 0.004;
	vec3 wn = normalize((INV_VIEW_MATRIX * vec4(NORMAL, 0.0)).xyz);
	vec3 nw = normalize(wn - vec3(0, 1, 0) * g);
	NORMAL = normalize((VIEW_MATRIX * vec4(nw, 0.0)).xyz);
}
