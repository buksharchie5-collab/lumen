const assert = require('assert');
const { parseVDF, get } = require('../src/vdf');
const lf = `"libraryfolders"
{
	"0"
	{
		"path"		"C:\\\\Program Files (x86)\\\\Steam"
		"apps"	{ "228980" "123" "730" "999" }
	}
	"1" { "path" "D:\\\\SteamLibrary" // comment
	 "apps" {} }
}`;
const r = parseVDF(lf);
assert.strictEqual(r.libraryfolders['0'].path, 'C:\\Program Files (x86)\\Steam');
assert.strictEqual(r.libraryfolders['1'].path, 'D:\\SteamLibrary');
assert.strictEqual(r.libraryfolders['0'].apps['730'], '999');
const acf = `"AppState"\n{\n\t"appid"\t\t"3527290"\n\t"name"\t\t"PEAK"\n\t"StateFlags"\t\t"4"\n\t"installdir"\t\t"PEAK"\n\t"LastPlayed"\t\t"1733700000"\n\t"SizeOnDisk"\t\t"1100000000"\n\t"UserConfig"\n\t{\n\t\t"language"\t\t"english"\n\t}\n}`;
const a = get(parseVDF(acf), 'appstate');
assert.strictEqual(a.name, 'PEAK');
assert.strictEqual(get(a, 'userconfig', 'LANGUAGE'), 'english');
const lc = `"UserLocalConfigStore"{"Software"{"valve"{"Steam"{"apps"{"730"{"Playtime"	"39120" "LastPlayed" "1"}}}}}}`;
assert.strictEqual(get(parseVDF(lc), 'UserLocalConfigStore', 'Software', 'Valve', 'Steam', 'apps', '730', 'Playtime'), '39120');
console.log('vdf ok');
