# Pinelab Plugin Philosophy

## Copy, configure, own

Writing code is getting easier. Learning what works reliably in production still takes time. We share production-tested Vendure features so you can start with working code and tests instead of a blank file.

Copy the plugin folder into your Vendure project, register it in your configuration and run its tests. From then on, **your team maintains the copy**. Check the Vendure versions listed in its README and run the tests again when you upgrade Vendure.

## Open for modification

Edit the code to fit your project. For example, if your warehouse needs another field on an order, change the mapping and add a test for it. You shouldn't have to wait for us to release a new configuration option.

We use Vendure's built-in services and extension points and prefer code you can read and change over abstractions designed to support every possible integration.

## One folder, one feature

The implementation, tests, examples, maintenance instructions and MIT license travel together. You don't need our repository, shared utilities or another Pinelab plugin to use the feature. Our [recipes](https://engineering.pinelab.studio/recipes/) show how to put building blocks together.

## Share improvements, not upgrade cycles

Copy-in plugins have no npm releases or plugin versions. We share fixes in this repository. Use Git history to see what changed and decide which improvements to bring into your project. Updates never overwrite your changes. If you fix an issue, please [tell us](https://github.com/Pinelab-studio/pinelab-vendure-plugins/issues) so others benefit too.

Existing npm plugins keep their published installation instructions and release process until we migrate them individually.
