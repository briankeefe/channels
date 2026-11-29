"""Run with the matching stock Hermes Python environment."""

import unittest

from proxy import model_families


class TopicModelsTest(unittest.TestCase):
    def test_family_uses_first_available_standard_model_and_its_native_levels(self):
        families = model_families(
            {
                'providers': [
                    {
                        'slug': 'openai-codex',
                        'authenticated': True,
                        'models': [
                            'gpt-6.2-sol',
                            'gpt-6.1-sol-pro',
                            'gpt-6.1-sol',
                            'gpt-6-sol',
                            'gpt-6-luna',
                        ],
                        'unavailable_models': ['gpt-6.2-sol'],
                    },
                    {
                        'slug': 'anthropic',
                        'authenticated': True,
                        'models': ['claude-sonnet-4-6', 'claude-haiku-4-5-20251001'],
                    },
                ]
            }
        )
        self.assertEqual(list(families), ['sol', 'luna', 'sonnet', 'haiku'])
        self.assertEqual(families['sol']['model'], 'gpt-6.1-sol')
        self.assertEqual(
            families['sol']['levels'], ['low', 'medium', 'high', 'xhigh', 'max']
        )
        self.assertEqual(
            families['sonnet']['levels'], ['none', 'low', 'medium', 'high', 'max']
        )
        self.assertEqual(families['haiku']['levels'], [])

    def test_unconfirmed_and_out_of_scope_providers_do_not_create_choices(self):
        self.assertEqual(
            model_families(
                {
                    'providers': [
                        {'slug': 'openai-codex', 'models': ['gpt-6-sol']},
                        {
                            'slug': 'anthropic',
                            'authenticated': False,
                            'models': ['claude-sonnet-5'],
                        },
                        {
                            'slug': 'openai-api',
                            'authenticated': True,
                            'models': ['gpt-6-sol'],
                        },
                    ]
                }
            ),
            {},
        )

    def test_extra_families_require_an_authenticated_native_row_and_available_matching_model(
        self,
    ):
        families = model_families(
            {
                'providers': [
                    {
                        'slug': 'gemini',
                        'authenticated': True,
                        'models': [
                            'gemini-3.8-flash',
                            'gemini-3.7-flash',
                            'gemini-3.5-flash-lite',
                            'gemini-embedding-2',
                        ],
                        'unavailable_models': ['gemini-3.8-flash'],
                        'capabilities': {'gemini-3.7-flash': {'reasoning': True}},
                    },
                    {
                        'slug': 'deepseek',
                        'authenticated': False,
                        'models': ['deepseek-v4-pro'],
                    },
                    {
                        'slug': 'xai',
                        'authenticated': True,
                        'is_user_defined': True,
                        'models': ['grok-4.6'],
                    },
                    {
                        'slug': 'xai-oauth',
                        'authenticated': True,
                        'models': ['grok-4.6'],
                    },
                ]
            }
        )
        self.assertEqual(
            families,
            {
                'gemini-flash': dict(
                    label='Flash',
                    brand='Gemini',
                    model='gemini-3.7-flash',
                    provider='gemini',
                    levels=[],
                ),
                'gemini-flash-lite': dict(
                    label='Flash-Lite',
                    brand='Gemini',
                    model='gemini-3.5-flash-lite',
                    provider='gemini',
                    levels=[],
                ),
            },
        )
