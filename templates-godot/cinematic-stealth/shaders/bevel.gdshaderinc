// Fake rounded edges for box geometry: bends the normal near each edge so edges
// catch light the way real chamfers do. Needs object-space position and normal
// and the box half size (an instance uniform, so one material serves all sizes).
float bevel(vec3 lp, vec3 ln, vec3 h, float r, out vec3 n_obj) {
	vec3 an = abs(ln);
	vec3 axis_n = an.x > an.y && an.x > an.z ? vec3(1, 0, 0) : (an.y > an.z ? vec3(0, 1, 0) : vec3(0, 0, 1));
	vec3 d = h - abs(lp);          // distance to each pair of faces
	d += axis_n * 1e3;             // ignore the face we are on
	float dm = min(d.x, min(d.y, d.z));
	vec3 toward = vec3(0.0);
	if (dm == d.x) toward = vec3(sign(lp.x), 0, 0);
	else if (dm == d.y) toward = vec3(0, sign(lp.y), 0);
	else toward = vec3(0, 0, sign(lp.z));
	float e = 1.0 - smoothstep(0.0, r, dm);
	n_obj = normalize(ln + toward * e * 1.2);
	return e;
}
