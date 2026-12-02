import importlib.util
import pathlib
import unittest


MODULE_PATH = pathlib.Path(__file__).resolve().parents[1] / "crs.py"
SPEC = importlib.util.spec_from_file_location("gcpia_crs", MODULE_PATH)
CRS_MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(CRS_MODULE)


class TransformTests(unittest.TestCase):
    def test_wgs84_identity_preserves_axis_order(self):
        result = CRS_MODULE.transform_to_wgs84("EPSG:4326", [[100.501, 13.751]])
        self.assertAlmostEqual(result[0][0], 100.501, places=7)
        self.assertAlmostEqual(result[0][1], 13.751, places=7)

    def test_web_mercator_to_wgs84(self):
        result = CRS_MODULE.transform_to_wgs84("EPSG:3857", [[11131949.0793, 1545550.2013]])
        self.assertAlmostEqual(result[0][0], 100.0, places=4)
        self.assertAlmostEqual(result[0][1], 13.75, places=2)

    def test_proj_longlat_header_used_by_odm(self):
        result = CRS_MODULE.transform_to_wgs84(
            "+proj=longlat +datum=WGS84 +no_defs",
            [[99.71180324, 18.29471022]],
        )
        self.assertAlmostEqual(result[0][0], 99.71180324, places=7)
        self.assertAlmostEqual(result[0][1], 18.29471022, places=7)

    def test_rejects_non_finite_coordinate(self):
        with self.assertRaisesRegex(ValueError, "non-finite"):
            CRS_MODULE.transform_to_wgs84("EPSG:4326", [[float("nan"), 13.0]])


if __name__ == "__main__":
    unittest.main()

