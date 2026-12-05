// Детектор лиц для Windows: Windows.Media.FaceAnalysis (WinRT).
// Контракт совпадает с macOS-версией на Apple Vision:
//   vision_scan --faces-only frame_001.jpg frame_002.jpg ...
// → [{"width":640,"height":360,"faces":[{"x":0.1,"y":0.2,"w":0.3,"h":0.4,"conf":1,"mouth":0}]}]
// Координаты нормализованы, начало — левый верхний угол.
using System.Text;
using System.Text.Json;
using Windows.Graphics.Imaging;
using Windows.Media.FaceAnalysis;
using Windows.Storage;
using Windows.Storage.Streams;

Console.OutputEncoding = Encoding.UTF8;

var files = args.Where(a => !a.StartsWith("--", StringComparison.Ordinal)).ToArray();
var results = new List<Dictionary<string, object>>();

FaceDetector? detector = null;
try
{
    detector = await FaceDetector.CreateAsync();
}
catch (Exception error)
{
    Console.Error.WriteLine($"FaceDetector: {error.Message}");
}

foreach (var path in files)
{
    var faces = new List<Dictionary<string, object>>();
    var frame = new Dictionary<string, object>
    {
        ["width"] = 0,
        ["height"] = 0,
        ["faces"] = faces,
    };
    try
    {
        var full = Path.GetFullPath(path);
        var file = await StorageFile.GetFileFromPathAsync(full);
        using IRandomAccessStream stream = await file.OpenAsync(FileAccessMode.Read);
        var decoder = await BitmapDecoder.CreateAsync(stream);
        using var decoded = await decoder.GetSoftwareBitmapAsync(
            BitmapPixelFormat.Bgra8,
            BitmapAlphaMode.Ignore
        );
        /* JPEG-декодер не умеет сразу Gray8 — конвертируем сами. */
        using var bitmap = SoftwareBitmap.Convert(
            decoded,
            BitmapPixelFormat.Gray8,
            BitmapAlphaMode.Ignore
        );
        frame["width"] = bitmap.PixelWidth;
        frame["height"] = bitmap.PixelHeight;
        if (detector != null)
        {
            var detected = await detector.DetectFacesAsync(bitmap);
            foreach (var face in detected)
            {
                var box = face.FaceBox;
                faces.Add(
                    new Dictionary<string, object>
                    {
                        ["x"] = (double)box.X / bitmap.PixelWidth,
                        ["y"] = (double)box.Y / bitmap.PixelHeight,
                        ["w"] = (double)box.Width / bitmap.PixelWidth,
                        ["h"] = (double)box.Height / bitmap.PixelHeight,
                        // WinRT не отдаёт уверенность и раскрытие рта: для трекинга
                        // достаточно бокса, спикер выбирается по размеру и близости.
                        ["conf"] = 1.0,
                        ["mouth"] = 0.0,
                    }
                );
            }
        }
    }
    catch (Exception error)
    {
        frame["error"] = error.Message;
    }
    results.Add(frame);
}

Console.WriteLine(
    JsonSerializer.Serialize(
        results,
        new JsonSerializerOptions { WriteIndented = false }
    )
);
return 0;
