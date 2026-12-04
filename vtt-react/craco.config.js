const path = require('path');
const webpack = require('webpack');
const CssMinimizerPlugin = require('css-minimizer-webpack-plugin');

module.exports = {
  devServer: {
    port: 3000,
    host: '0.0.0.0', // Allow connections from any host
    // Proxy WoW icons to avoid CORS issues
    proxy: {
      '/api/wow-icons': {
        target: 'https://wow.zamimg.com/images/wow/icons/large/',
        changeOrigin: true,
        pathRewrite: {
          '^/api/wow-icons': '',
        },
        headers: {
          'Access-Control-Allow-Origin': '*',
        },
      },
    },
    // Ensure chunks are served from the correct port
    devMiddleware: {
      publicPath: '/',
      writeToDisk: false, // Use in-memory filesystem for development
    },
    // Fix for chunk loading issues
    allowedHosts: 'all',
    headers: {
      'Access-Control-Allow-Origin': '*',
    },
    // Hot module replacement configuration
    hot: true,
    liveReload: true,
    // Ensure chunks are properly handled
    historyApiFallback: {
      disableDotRule: true,
    },
  },
  webpack: {
    configure: (webpackConfig, { env, paths }) => {
      // Suppress source map warnings from react-zoom-pan-pinch and other
      // node_modules that ship broken source maps (missing .ts source files).
      webpackConfig.ignoreWarnings = [
        // Message-based match (catches the text in the warning message itself)
        /Failed to parse source map/,
        // Module-based match (catches warnings whose originating module is in node_modules)
        { module: /node_modules/ },
      ];

      const oneOf = webpackConfig.module.rules.find(rule => Array.isArray(rule.oneOf))?.oneOf;
      if (oneOf) {
        const fallbackIndex = oneOf.findIndex(rule => rule.type === 'asset/resource');
        oneOf.splice(fallbackIndex < 0 ? oneOf.length : fallbackIndex, 0, { test: /\.cjs$/, type: 'javascript/auto' });
        for (const rule of oneOf) {
          if (typeof rule.loader === 'string' && rule.loader.includes('babel-loader') && rule.options && !rule.options.sourceType) {
            rule.options.sourceType = 'unambiguous';
          }
        }
      }

      // Allow CommonJS @babel/runtime/helpers/* emitted when sourceType:'unambiguous' compiles CJS files in src/
      const moduleScopePlugin = webpackConfig.resolve?.plugins?.find(
        plugin => plugin?.constructor?.name === 'ModuleScopePlugin'
      );
      if (moduleScopePlugin && Array.isArray(moduleScopePlugin.allowedPaths)) {
        const babelRuntimeHelpersDir = path.dirname(
          require.resolve('@babel/runtime/helpers/objectSpread2', {
            paths: [require.resolve('babel-preset-react-app'), __dirname],
          })
        );
        if (!moduleScopePlugin.allowedPaths.includes(babelRuntimeHelpersDir)) {
          moduleScopePlugin.allowedPaths.push(babelRuntimeHelpersDir);
        }
      }

      // Fix chunk loading issues by ensuring correct public path
      if (env === 'development') {
        // Ensure correct public path for chunk loading
        // This should already be set correctly by CRA, but we ensure it here
        webpackConfig.output.publicPath = '/';
        
        // RE-ENABLED CACHE: The project now has massive static data files (32+ classes, 3MB+ JS).
        // Disabling cache makes every change take 10-15s to recompile.
        // We use a filesystem cache with a specific version to ensure consistency.
        webpackConfig.cache = {
          type: 'filesystem',
            version: '2.3.0',
          buildDependencies: {
            config: [__filename],
          },
        };
        
        // Disable concatenateModules (scope hoisting) to prevent TDZ errors
        // ("Cannot access '__WEBPACK_DEFAULT_EXPORT__' before initialization")
        // caused by webpack reordering large modules in concatenated scope
        webpackConfig.optimization = {
          ...webpackConfig.optimization,
          concatenateModules: false,
        };
      }
      if (env === 'production') {
        // Configure CSS minification with safer settings
        const miniCssExtractPlugin = webpackConfig.plugins.find(
          plugin => plugin.constructor.name === 'MiniCssExtractPlugin'
        );
        if (miniCssExtractPlugin) {
          miniCssExtractPlugin.options = {
            ...miniCssExtractPlugin.options,
            ignoreOrder: true, // Disable CSS order warnings
          };
        }

        // CSS minification re-enabled with a UTF-8-safe cssnano preset.
        // The original "special character issues" came from non-ASCII chars in CSS
        // content: properties (box-drawing chars U+2500/U+2550 in AdvancedTravelDisplay.css,
        // em-dashes in AccountDashboard.css, etc.). Modern cssnano preserves these
        // when mergeLonghand and cssDeclarationSorter are disabled (they were the rules
        // that mangled multibyte content: values in older versions).
        webpackConfig.optimization.minimizer = webpackConfig.optimization.minimizer.filter(
          plugin => !plugin.constructor.name.includes('Css') && !plugin.constructor.name.includes('CSS')
        );
        webpackConfig.optimization.minimizer.push(
          new CssMinimizerPlugin({
            minimizerOptions: {
              preset: [
                'default',
                {
                  mergeLonghand: false, // preserves content: "\f001" Font Awesome escapes
                  cssDeclarationSorter: false, // avoids reordering that broke UTF-8 content
                  normalizeUrl: false,
                  svgo: false, // Disable svgo to prevent parsing errors on inline SVG data URLs
                  discardComments: { removeAll: true },
                },
              ],
            },
          })
        );

        // Enable tree shaking and dead code elimination
        webpackConfig.optimization = {
          ...webpackConfig.optimization,
          usedExports: true,
          // NOTE: sideEffects: false + concatenateModules: true causes
          // "Cannot access '__WEBPACK_DEFAULT_EXPORT__' before initialization"
          // in chunks with large imported modules (ClassResourceBar 9k+ lines).
          // Removing both avoids TDZ errors from incorrect scope-hoisted module ordering.
        };

        // Enhanced bundle splitting for better caching and smaller initial bundle
        webpackConfig.optimization.splitChunks = {
          chunks: 'all',
          maxInitialRequests: 25,
          minSize: 20000,
          cacheGroups: {
            // React core - separate chunk for React/ReactDOM
            react: {
              test: /[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom)[\\/]/,
              name: 'react',
              chunks: 'all',
              priority: 20,
              enforce: true,
            },
            // Firebase - large SDK, split into separate chunk
            firebase: {
              test: /[\\/]node_modules[\\/]firebase[\\/]/,
              name: 'firebase',
              chunks: 'all',
              priority: 15,
              enforce: true,
            },
            // FontAwesome - large icon library
            fontawesome: {
              test: /[\\/]node_modules[\\/]@fortawesome[\\/]/,
              name: 'fontawesome',
              chunks: 'all',
              priority: 15,
              enforce: true,
            },
            // UI libraries
            ui: {
              test: /[\\/]node_modules[\\/](react-bootstrap|react-tooltip|react-draggable|react-resizable|react-icons)[\\/]/,
              name: 'ui',
              chunks: 'all',
              priority: 14,
              enforce: true,
            },
            // Charting library - only used in specific components
            charts: {
              test: /[\\/]node_modules[\\/]recharts[\\/]/,
              name: 'charts',
              chunks: 'async', // Only load when needed
              priority: 13,
              enforce: true,
            },
            // Socket.io - only needed for multiplayer
            socketio: {
              test: /[\\/]node_modules[\\/]socket\.io-client[\\/]/,
              name: 'socketio',
              chunks: 'async', // Only load when needed
              priority: 13,
              enforce: true,
            },
            // Other large vendor libraries
            vendors: {
              test: /[\\/]node_modules[\\/]/,
              name: 'vendors',
              chunks: 'all',
              priority: 10,
              minChunks: 2,
            },
            // Static data chunks to prevent main bundle bloating
            dataCreatures: {
              test: /[\\/]src[\\/]data[\\/]creatureData\.json/,
              name: 'data-creatures',
              chunks: 'all',
              priority: 9,
              enforce: true,
            },
            dataClasses: {
              test: /[\\/]src[\\/]data[\\/]classes[\\/]/,
              name: 'data-classes',
              chunks: 'all',
              priority: 9,
              enforce: true,
            },
            dataTalents: {
              test: /[\\/]src[\\/]data[\\/]talentTrees[\\/]/,
              name: 'data-talents',
              chunks: 'all',
              priority: 9,
              enforce: true,
            },
            dataOther: {
              test: /[\\/]src[\\/]data[\\/]/,
              name: 'data-other',
              chunks: 'all',
              priority: 8,
              enforce: true,
            },
            // Services - split into separate chunk
            services: {
              test: /[\\/]src[\\/]services[\\/]/,
              name: 'services',
              chunks: 'all',
              priority: 8,
              enforce: true,
            },
            // Stores - split into separate chunk
            stores: {
              test: /[\\/]src[\\/]store[\\/]/,
              name: 'stores',
              chunks: 'all',
              priority: 7,
              enforce: true,
            },
            // Common code shared between chunks
            common: {
              name: 'common',
              minChunks: 2,
              chunks: 'all',
              priority: 5,
              reuseExistingChunk: true,
            },
          },
        };
      }

      // Remove ESLint plugin entirely to avoid CI errors
      webpackConfig.plugins = webpackConfig.plugins.filter(
        plugin => plugin.constructor.name !== 'ESLintWebpackPlugin'
      );

      // Disable React Refresh in production to avoid Babel errors
      if (env === 'production') {
        webpackConfig.plugins = webpackConfig.plugins.filter(
          plugin => plugin.constructor.name !== 'ReactRefreshWebpackPlugin'
        );
      }

      // Add DefinePlugin to inject environment variables globally
      webpackConfig.plugins.push(
        new webpack.DefinePlugin({
          __NODE_ENV__: JSON.stringify(env),
          __PUBLIC_URL__: JSON.stringify(process.env.PUBLIC_URL || ''),
        })
      );

      // Disable Workbox service worker generation to prevent stale browser caching
      if (env === 'production') {
        webpackConfig.plugins = webpackConfig.plugins.filter(
          plugin => plugin.constructor.name !== 'GenerateSW' && plugin.constructor.name !== 'InjectManifest'
        );

        // Configure TerserPlugin to remove console.logs
        // TerserPlugin is typically already in the minimizer array
        if (webpackConfig.optimization && webpackConfig.optimization.minimizer) {
          webpackConfig.optimization.minimizer.forEach((plugin) => {
            // Check if this is TerserPlugin (works with both webpack 4 and 5)
            if (plugin.constructor && plugin.constructor.name === 'TerserPlugin') {
              // Update existing TerserPlugin options
              plugin.options = {
                ...plugin.options,
                terserOptions: {
                  ...(plugin.options?.terserOptions || {}),
                  compress: {
                    ...(plugin.options?.terserOptions?.compress || {}),
                    drop_console: true, // Remove all console.* calls
                    drop_debugger: true, // Remove debugger statements
                  },
                },
              };
            }
          });
        }
      }

      return webpackConfig;
    },
  },
};
