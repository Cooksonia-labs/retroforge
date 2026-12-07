// Overcast sky for a harbour city: a gradient, a low cloud deck lit from below
// (orange by the city at night, grey by day, warm at the horizon at dawn),
// and the sun's glow when it is up. Every stage and mission sets the colours.
shader_type sky;
#include "res://shaders/noise.gdshaderinc"

uniform vec3 top_color : source_color = vec3(0.012, 0.013, 0.02);
uniform vec3 horizon_color : source_color = vec3(0.2, 0.11, 0.06);
uniform vec3 cloud_light : source_color = vec3(0.22, 0.13, 0.07);
uniform float clouds = 0.9;
uniform vec3 sun_dir = vec3(0.0, -1.0, 0.0);
uniform vec3 sun_color : source_color = vec3(1.0, 0.6, 0.35);
uniform float brightness = 0.9;

void sky() {
	vec3 d = normalize(EYEDIR);
	float y = d.y;
	vec3 col = mix(horizon_color, top_color, smoothstep(-0.05, 0.55, y));
	vec2 cp = d.xz / max(y + 0.15, 0.05);
	float c = fbm(cp * 0.9 + TIME * 0.008);
	col = mix(col, cloud_light * (0.6 + 0.9 * c), clouds * smoothstep(-0.1, 0.25, y) * 0.65);
	float sun = max(dot(d, normalize(sun_dir)), 0.0);
	col += sun_color * (pow(sun, 6.0) * 0.6 + pow(sun, 120.0) * 2.0) * step(-0.2, sun_dir.y);
	COLOR = col * brightness;
}
