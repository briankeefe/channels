"""Run with the matching stock Hermes Python environment."""
import unittest

from proxy import model_families


class TopicModelsTest(unittest.TestCase):
    def test_family_uses_first_available_standard_model_and_its_native_levels(self):
        families = model_families({'providers': [
            {'slug': 'openai-codex', 'authenticated': True, 'models': [
                'gpt-6.2-sol', 'gpt-6.1-sol-pro', 'gpt-6.1-sol', 'gpt-6-sol', 'gpt-6-luna'],
             'unavailable_models': ['gpt-6.2-sol']},
            {'slug': 'anthropic', 'authenticated': True, 'models': [
                'claude-sonnet-4-6', 'claude-haiku-4-5-20251001']},
        ]})
        self.assertEqual(list(families), ['sol', 'luna', 'sonnet', 'haiku'])
        self.assertEqual(families['sol']['model'], 'gpt-6.1-sol')
        self.assertEqual(families['sol']['levels'], ['low', 'medium', 'high', 'xhigh', 'max'])
        self.assertEqual(families['sonnet']['levels'], ['none', 'low', 'medium', 'high', 'max'])
        self.assertEqual(families['haiku']['levels'], [])

    def test_unconfirmed_and_out_of_scope_providers_do_not_create_choices(self):
        self.assertEqual(model_families({'providers': [
            {'slug': 'openai-codex', 'models': ['gpt-6-sol']},
            {'slug': 'anthropic', 'authenticated': False, 'models': ['claude-sonnet-5']},
            {'slug': 'openai-api', 'authenticated': True, 'models': ['gpt-6-sol']},
        ]}), {})
