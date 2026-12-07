// Old-town paving in world space: rounded setts in staggered rows, worn
// smooth on top, dark sand in the joints, and water lying in the joints when
// it has rained. Warm or grey by the colour given.
shader_type spatial;
#include "res://shaders/noise.gdshaderinc"
uniform vec3 stone : source_color = vec3(0.42, 0.38, 0.33);
uniform vec3 joint : source_color = vec3(0.2, 0.18, 0.15);
uniform float wet : hint_range(0.0, 1.0) = 0.0;
uniform float size = 0.11;
varying vec3 wp;
void vertex() { wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; }
void fragment() {
	vec2 w = wp.xz + vec2(fbm(wp.xz * 0.7), fbm(wp.zx * 0.7)) * 0.12;
	vec2 q = w / vec2(size * 1.3, size);
	float row = floor(q.y);
	q.x += hash12(vec2(row, 3.0)) * 0.8 + mod(row, 2.0) * 0.5;
	vec2 id = floor(q);
	vec2 f = fract(q) - 0.5;
	// a sett: a rounded square, slightly irregular per stone
	vec2 r = vec2(0.42, 0.40) + 0.05 * vec2(hash12(id), hash12(id + 7.0));
	vec2 d = abs(f) - r + 0.08;
	float edge = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - 0.08;
	float face = smoothstep(0.02, -0.03, edge);
	float dome = face * (1.0 - dot(f, f) * 1.6);
	float tint = 0.72 + 0.45 * hash12(id + 2.0) + 0.15 * fbm(wp.xz * 9.0) + 0.2 * (fbm(wp.xz * 0.3) - 0.5);
	vec3 col = mix(joint, stone * tint, face);
	float puddle = wet * (1.0 - face);
	ALBEDO = col * (1.0 - 0.35 * wet * face) * (1.0 - 0.4 * puddle);
	ROUGHNESS = mix(0.7, 0.35, wet) * face + mix(0.9, 0.05, puddle) * (1.0 - face);
	// the dome of each stone, through the normal
	vec2 g = vec2(dFdx(dome), dFdy(dome));
	NORMAL_MAP = normalize(vec3(-g * 6.0, 1.0)) * 0.5 + 0.5;
}
