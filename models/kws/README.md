# Wake word model

`sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01` (fp32 encoder/decoder/joiner, `tokens.txt`) from the
k2-fsa project, https://github.com/k2-fsa/sherpa-onnx/releases/tag/kws-models, Apache License 2.0.
A streaming zipformer transducer trained with icefall on GigaSpeech XL (English, 500 BPE units).

`bpe.vocab` is the piece list with scores from the release's `bpe.model` (sentencepiece unigram), written
out as `piece<TAB>score` so `kws.js` can spell wake names into pieces without Python.
